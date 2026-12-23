"""Cash that moves through the drawer without a sale (batch 74).

Fuel, gas and an employee's advance come out of the drawer during the day, and a
customer's repayment goes in. None of it could be recorded, so every honest
shift closed short and explained itself in one free-text line.
"""
from __future__ import annotations

import uuid

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.customers.models import CustomerSettlement
from apps.shifts.models import Shift
from tests.factories import envelope, make_branch, make_customer, make_device, make_manager, order_payload, record, shift_payload

PUSH = "/api/v1/sync/push/"
PULL = "/api/v1/sync/pull/"


def movement(kind: str, amount: int, **extra) -> dict:
    return {"id": str(uuid.uuid4()), "kind": kind, "amount_minor": str(amount), "note": "",
            "taken_at": timezone.now().isoformat(), **extra}


class DrawerTests(TestCase):
    def setUp(self):
        self.branch = make_branch()
        _, token = make_device(branch=self.branch)
        self.till = APIClient()
        self.till.credentials(HTTP_AUTHORIZATION=f"Device {token}")
        make_manager(branch=self.branch)
        self.manager = APIClient()
        self.manager.post("/api/v1/auth/login/", {"username": "manager", "password": "correct-horse-battery"}, format="json")

    def push(self, kind, payload):
        return self.till.post(PUSH, envelope(record(kind, payload)), format="json").data["results"][0]

    def settlement(self, customer, amount=5_000, **extra):
        return {"id": str(uuid.uuid4()), "customer_id": str(customer.id), "amount_minor": str(amount), "method": "cash",
                "reference": "", "received_by_name": "سمية", "taken_at": timezone.now().isoformat(), **extra}

    def test_a_shift_carries_its_movements_and_the_manager_reads_them(self):
        payload = shift_payload() | {"movements": [
            movement("fuel", 3_000, note="بنزين المولد"),
            movement("deposit", 10_000),
            movement("gas", 9_000, is_void=True),
        ]}
        self.assertEqual(self.push("shift", payload)["status"], "accepted")
        [shift] = self.manager.get("/api/v1/shifts/").data
        self.assertEqual(
            [(m["kind"], m["amount_minor"], m["note"], m["is_void"]) for m in shift["movements"]],
            [("fuel", "3000", "بنزين المولد", False), ("deposit", "10000", "", False), ("gas", "9000", "", True)],
        )
        # The server's own arithmetic agrees: float 0 + in 10,000 − out 3,000.
        self.assertEqual(Shift.objects.get().recompute_expected_cash(), 7_000)

    def test_a_till_from_before_still_closes_its_shift(self):
        self.assertEqual(self.push("shift", shift_payload())["status"], "accepted")

    def test_an_unknown_kind_or_no_amount_is_refused(self):
        for bad in (movement("bribe", 1_000), movement("fuel", 0)):
            self.assertEqual(self.push("shift", shift_payload() | {"movements": [bad]})["status"], "rejected")

    def test_a_repayment_taken_at_the_till_reaches_the_account_once(self):
        customer = make_customer(branch=self.branch)
        payload = self.settlement(customer, shift_ref=str(uuid.uuid4()))
        self.assertEqual(self.push("settlement", payload)["status"], "accepted")
        self.assertEqual(self.push("settlement", payload)["status"], "duplicate")
        row = CustomerSettlement.objects.get()
        self.assertEqual((row.amount_minor, row.received_by_name, str(row.shift_ref)), (5_000, "سمية", payload["shift_ref"]))

    def test_a_transfer_repayment_needs_its_reference(self):
        customer = make_customer(branch=self.branch)
        self.assertEqual(self.push("settlement", self.settlement(customer, method="bank"))["status"], "rejected")

    def test_a_repayment_to_another_branchs_customer_is_refused(self):
        stranger = make_customer(branch=make_branch())
        self.assertEqual(self.push("settlement", self.settlement(stranger))["status"], "rejected")

    def test_the_till_learns_what_each_customer_owes(self):
        customer = make_customer(branch=self.branch)
        make_customer(branch=self.branch)
        credit = {"id": str(uuid.uuid4()), "method": "credit", "amount_minor": "25000",
                  "customer_id": str(customer.id), "taken_at": timezone.now().isoformat()}
        self.push("order", order_payload(payments=[credit]))
        self.push("settlement", self.settlement(customer, 5_000))
        self.assertEqual(self.till.get(PULL).data["customer_balances"], [{"id": str(customer.id), "balance_minor": "20000"}])

    def test_shifts_can_be_read_for_a_period(self):
        self.push("shift", shift_payload())
        tomorrow = (timezone.now() + timezone.timedelta(days=1)).isoformat()
        self.assertEqual(len(self.manager.get("/api/v1/shifts/", {"to": tomorrow}).data), 1)
        self.assertEqual(len(self.manager.get("/api/v1/shifts/", {"from": tomorrow}).data), 0)
