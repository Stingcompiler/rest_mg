"""Money given back on a closed bill (batch 81).

A closed bill is history, and stays so. A dish sent back had no record at all:
the cashier took the money out of the drawer and the shift closed short.
"""
from __future__ import annotations

import uuid
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.customers.balances import outstanding
from apps.customers.models import Customer
from apps.orders.models import Order, Refund
from apps.shifts.models import Shift
from tests.factories import envelope, make_branch, make_customer, make_device, make_manager, order_payload, record, shift_payload

PUSH = "/api/v1/sync/push/"


class RefundTests(TestCase):
    def setUp(self):
        self.branch = make_branch()
        self.till = self.device(self.branch)
        make_manager(branch=self.branch)
        self.manager = APIClient()
        self.manager.post("/api/v1/auth/login/", {"username": "manager", "password": "correct-horse-battery"}, format="json")
        self.order = order_payload(total=25_000)

    def device(self, branch):
        _, token = make_device(branch=branch)
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Device {token}")
        return client

    def push(self, kind, payload, till=None):
        return (till or self.till).post(PUSH, envelope(record(kind, payload)), format="json").data["results"][0]

    def refund(self, amount=10_000, **extra):
        return {"id": str(uuid.uuid4()), "order_id": self.order["id"], "amount_minor": str(amount), "method": "cash",
                "reference": "", "reason": "الطبق بارد", "by_name": "سمية", "taken_at": timezone.now().isoformat(),
                "lines": [{"line_id": self.order["lines"][0]["id"], "name_ar": "شاورما لحم", "qty": 1}], **extra}

    def on_credit(self):
        customer = make_customer(branch=self.branch)
        self.order["payments"] = [{"id": str(uuid.uuid4()), "method": "credit", "amount_minor": "25000",
                                   "customer_id": str(customer.id), "taken_at": timezone.now().isoformat()}]
        self.assertEqual(self.push("order", self.order)["status"], "accepted")
        return customer

    def assertRefused(self, result, code):
        self.assertEqual((result["status"], result["reason"]["code"]), ("rejected", code))

    def test_is_its_own_record_and_the_bill_stays_as_it_was(self):
        self.push("order", self.order)
        payload = self.refund(shift_ref=str(uuid.uuid4()))
        self.assertEqual(self.push("refund", payload)["status"], "accepted")
        self.assertEqual(self.push("refund", payload)["status"], "duplicate")
        row = Refund.objects.get()
        self.assertEqual((row.amount_minor, row.reason, row.by_name, row.lines[0]["qty"]), (10_000, "الطبق بارد", "سمية", 1))
        order = Order.objects.get()
        self.assertEqual((order.status, order.total_minor, order.payments.count()), ("closed", 25_000, 1))

    def test_never_more_than_was_paid(self):
        self.push("order", self.order)
        self.push("refund", self.refund(20_000))
        self.assertRefused(self.push("refund", self.refund(5_001)), "refund_exceeds")
        self.assertRefused(self.push("refund", self.refund(1_000, method="credit")), "refund_exceeds")
        self.assertEqual(self.push("refund", self.refund(5_000))["status"], "accepted")

    def test_waits_for_its_bill(self):
        payload = self.refund()
        self.assertRefused(self.push("refund", payload), "order_not_found")
        self.push("order", {**self.order, "status": "sent", "closed_at": None, "payments": []})
        self.assertRefused(self.push("refund", payload), "order_not_closed")
        self.push("order", self.order)
        self.assertEqual(self.push("refund", payload)["status"], "accepted")

    def test_another_branch_cannot_give_our_money_back(self):
        self.push("order", self.order)
        self.assertRefused(self.push("refund", self.refund(), self.device(make_branch())), "other_branch")

    def test_says_why_and_a_transfer_says_which(self):
        self.push("order", self.order)
        for bad in ({"reason": " "}, {"method": "bank"}, {"amount_minor": "0"}):
            self.assertEqual(self.push("refund", self.refund(**bad) if "amount_minor" not in bad else self.refund(0))["status"], "rejected", bad)

    def test_on_credit_it_comes_off_what_the_customer_owes(self):
        customer = self.on_credit()
        self.assertRefused(self.push("refund", self.refund(1_000)), "refund_exceeds")
        self.assertEqual(self.push("refund", self.refund(10_000, method="credit"))["status"], "accepted")
        self.assertEqual(outstanding(Customer.objects.all()), {customer.id: 15_000})
        line = self.manager.get(f"/api/v1/customers/{customer.id}/statement/").data["results"][0]
        self.assertEqual((line["kind"], line["method"], line["amount_minor"]), ("settlement", "refund", "10000"))
        report = self.manager.get("/api/v1/reports/revenue/").data
        # Nothing was received, so it is no repayment and no takings.
        self.assertEqual((report["credit_outstanding_minor"], report["settlements_minor"], report["collected_minor"]), ("15000", "0", "0"))

    def test_nobody_types_one_in_as_a_repayment(self):
        customer = self.on_credit()
        body = {"amount_minor": "1000", "method": "refund"}
        self.assertEqual(self.manager.post(f"/api/v1/customers/{customer.id}/settle/", body, format="json").status_code, 400)

    def test_the_takings_are_what_stayed(self):
        self.push("order", self.order)
        self.push("refund", self.refund(10_000))
        report = self.manager.get("/api/v1/reports/revenue/").data
        self.assertEqual((report["gross_minor"], report["collected_minor"], report["refunds_minor"], report["refund_count"]),
                         ("25000", "15000", "10000", 1))
        self.assertEqual(report["by_method"], {"cash": "15000"})
        # Counted on the day the money went back, not on the day of the sale.
        tomorrow = (timezone.now() + timedelta(days=1)).isoformat()
        self.assertEqual(self.manager.get("/api/v1/reports/revenue/", {"from": tomorrow}).data["refunds_minor"], "0")

    def test_the_manager_reads_each_one(self):
        self.push("order", self.order)
        self.push("refund", self.refund())
        body = self.manager.get("/api/v1/reports/refunds/").data
        self.assertEqual(body["total"], 1)
        row = body["results"][0]
        self.assertEqual((row["order_number"], row["amount_minor"], row["method"], row["reason"], row["by_name"], row["lines"][0]["name_ar"]),
                         ("1048", "10000", "cash", "الطبق بارد", "سمية", "شاورما لحم"))
        self.assertIn(self.till.get("/api/v1/reports/refunds/").status_code, (401, 403))

    def test_the_drawer_gave_it(self):
        out = {"id": str(uuid.uuid4()), "kind": "refund", "amount_minor": "10000", "note": "1048", "taken_at": timezone.now().isoformat()}
        self.assertEqual(self.push("shift", shift_payload(expected=0, counted=0) | {"opening_float_minor": "10000", "movements": [out]})["status"], "accepted")
        self.assertEqual(Shift.objects.get().recompute_expected_cash(), 0)
