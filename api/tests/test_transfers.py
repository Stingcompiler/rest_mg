"""Bank and wallet transfers a manager checks against the account (batch 73).

A forged or reused confirmation used to pass: the same reference was accepted
twice, and the manager saw only a total by method, never the transfers in it.
The system cannot tell a forged notification from a real one; it can show each
transfer once, flag a reference seen before, and keep what the manager found.
"""
from __future__ import annotations

import uuid

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import ManagerUser
from apps.audit.models import AuditLog
from apps.customers.models import CustomerSettlement
from apps.orders.models import Payment
from apps.orders.references import reference_key
from tests.factories import envelope, make_branch, make_customer, make_device, make_manager, order_payload, record

PUSH = "/api/v1/sync/push/"
TRANSFERS = "/api/v1/transfers/"
REVIEW = "/api/v1/transfers/review/"


def transfer(reference: str, amount: int = 25_000, method: str = "bank", **extra) -> dict:
    return {
        "id": str(uuid.uuid4()),
        "method": method,
        "amount_minor": str(amount),
        "reference": reference,
        "taken_at": timezone.now().isoformat(),
        **extra,
    }


class ReferenceKeyTests(TestCase):
    def test_the_same_reference_typed_differently_is_the_same(self):
        self.assertEqual(reference_key(" fT-123 456 "), reference_key("FT123456"))
        self.assertEqual(reference_key("١٢٣٤٥"), "12345")
        self.assertEqual(reference_key("۱۲۳۴۵"), "12345")
        self.assertEqual(reference_key("—"), "")


class TransfersTests(TestCase):
    def setUp(self):
        self.branch = make_branch()
        _, token = make_device(branch=self.branch)
        self.till = APIClient()
        self.till.credentials(HTTP_AUTHORIZATION=f"Device {token}")
        make_manager(branch=self.branch)
        self.manager = self._signed_in("manager")

    def _signed_in(self, username):
        client = APIClient()
        client.post("/api/v1/auth/login/", {"username": username, "password": "correct-horse-battery"}, format="json")
        return client

    def sell(self, *payments, status="closed"):
        total = sum(int(p["amount_minor"]) for p in payments)
        payload = order_payload(total=total, payments=list(payments), status=status)
        response = self.till.post(PUSH, envelope(record("order", payload)), format="json")
        self.assertEqual(response.data["results"][0]["status"], "accepted", response.data)
        return payload

    def rows(self, **params):
        response = self.manager.get(TRANSFERS, params)
        self.assertEqual(response.status_code, 200, response.data)
        return response.data["results"]

    def test_lists_transfers_and_wallets_not_cash_or_credit(self):
        self.sell(transfer("FT1001"))
        self.sell(transfer("W-2002", method="wallet"))
        self.sell({"id": str(uuid.uuid4()), "method": "cash", "amount_minor": "5000", "taken_at": timezone.now().isoformat()})
        rows = self.rows()
        self.assertEqual({row["reference"] for row in rows}, {"FT1001", "W-2002"})
        self.assertEqual(rows[0]["state"], "waiting")
        self.assertEqual(rows[0]["order_number"], "1048")
        self.assertEqual(rows[0]["taken_by"], "سمية")

    def test_a_repayment_by_transfer_is_listed_too(self):
        customer = make_customer(branch=self.branch)
        now = timezone.now()
        CustomerSettlement.objects.create(
            id=uuid.uuid4(), branch=self.branch, customer=customer, amount_minor=7_000, method="bank",
            reference="FT9", taken_at=now, received_by_name="سمية", created_at=now, updated_at=now,
        )
        [row] = self.rows()
        self.assertEqual((row["kind"], row["customer_name"], row["amount_minor"]), ("settlement", "أحمد", "7000"))

    def test_flags_a_reference_used_before_however_it_was_typed(self):
        self.sell(transfer("FT 1001"))
        self.sell(transfer("ft1001"))
        self.sell(transfer("FT1002"))
        flagged = {row["reference"]: row["duplicate"] for row in self.rows()}
        self.assertEqual(flagged, {"FT 1001": True, "ft1001": True, "FT1002": False})
        self.assertEqual(self.manager.get(TRANSFERS).data["summary"]["duplicate_count"], 2)

    def test_the_older_use_is_found_outside_the_period(self):
        self.sell(transfer("FT1001"))
        Payment.objects.update(taken_at=timezone.now() - timezone.timedelta(days=90))
        self.sell(transfer("FT1001"))
        since = (timezone.now() - timezone.timedelta(days=1)).isoformat()
        [row] = self.rows(**{"from": since})
        self.assertTrue(row["duplicate"])

    def test_shows_what_the_cashier_had_not_seen_arrive(self):
        self.sell(transfer("FT1001", unconfirmed=True))
        self.assertTrue(self.rows()[0]["unconfirmed"])

    def test_the_manager_marks_what_arrived_and_what_did_not(self):
        self.sell(transfer("FT1", 10_000))
        self.sell(transfer("FT2", 20_000))
        ids = {row["reference"]: row["id"] for row in self.rows()}
        self.assertEqual(
            self.manager.post(REVIEW, {"ids": [ids["FT1"]], "state": "received"}, format="json").status_code, 200
        )
        self.manager.post(REVIEW, {"ids": [ids["FT2"]], "state": "missing"}, format="json")

        self.assertEqual([row["reference"] for row in self.rows(state="received")], ["FT1"])
        self.assertEqual([row["reference"] for row in self.rows(state="missing")], ["FT2"])
        self.assertEqual(self.rows(state="waiting"), [])
        summary = self.manager.get(TRANSFERS, {"state": "received"}).data["summary"]
        # The summary is the period's, whichever tab is open.
        self.assertEqual(summary["missing_minor"], "20000")
        self.assertEqual(summary["received_minor"], "10000")
        self.assertEqual(summary["waiting_count"], 0)
        self.assertEqual(self.rows(state="missing")[0]["reviewed_by"], "manager")
        self.assertEqual(AuditLog.objects.filter(action="transfer.reviewed").count(), 2)

    def test_a_mark_can_be_taken_back(self):
        self.sell(transfer("FT1"))
        [row] = self.rows()
        self.manager.post(REVIEW, {"ids": [row["id"]], "state": "received"}, format="json")
        self.manager.post(REVIEW, {"ids": [row["id"]], "state": "waiting"}, format="json")
        self.assertEqual(self.rows()[0]["state"], "waiting")

    def test_a_mark_survives_the_bill_being_pushed_again(self):
        """A live order's payments are rewritten on every push."""
        payment = transfer("FT1")
        payload = self.sell(payment, status="sent")
        self.manager.post(REVIEW, {"ids": [payment["id"]], "state": "received"}, format="json")
        payload["status"] = "closed"
        self.till.post(PUSH, envelope(record("order", payload)), format="json")
        self.assertEqual(self.rows()[0]["state"], "received")

    def test_only_managers_of_the_branch(self):
        self.sell(transfer("FT1"))
        [row] = self.rows()
        make_manager(branch=self.branch, username="till", role=ManagerUser.Role.CASHIER)
        cashier = self._signed_in("till")
        self.assertEqual(cashier.get(TRANSFERS).status_code, 403)
        self.assertEqual(cashier.post(REVIEW, {"ids": [row["id"]], "state": "received"}, format="json").status_code, 403)

    def test_bad_input_is_refused(self):
        self.assertEqual(self.manager.get(TRANSFERS, {"state": "nonsense"}).status_code, 400)
        self.assertEqual(self.manager.post(REVIEW, {"ids": [], "state": "received"}, format="json").status_code, 400)
        unknown = self.manager.post(REVIEW, {"ids": [str(uuid.uuid4())], "state": "received"}, format="json")
        self.assertEqual(unknown.status_code, 404)
