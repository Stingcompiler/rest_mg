"""Refunds that need the manager's code (batch 85)."""
from __future__ import annotations

import hashlib
import json

from apps.orders.models import Refund
from apps.profiles.models import RestaurantProfile
from django.utils import timezone
from rest_framework.test import APIClient
from tests.factories import make_manager
from tests.test_refunds import RefundTests as Base

import uuid

RULE = "/api/v1/reports/refunds/rule/"


class RefundRuleTests(Base):
    def setUp(self):
        super().setUp()
        now = timezone.now()
        RestaurantProfile.objects.create(id=uuid.uuid4(), branch=self.branch, name_ar="مطعم", slug="r",
                                         created_at=now, updated_at=now, landing_page_enabled=True)

    def rule(self, **body):
        return self.manager.post(RULE, body, format="json")

    def test_the_till_gets_a_hash_and_nobody_gets_the_code(self):
        self.assertIsNone(self.till.get("/api/v1/sync/pull/").data["refund_rule"])
        self.assertEqual(self.rule(limit_minor="5000", code="246810").data, {"limit_minor": "5000", "has_code": True})
        self.assertEqual(self.manager.get(RULE).data, {"limit_minor": "5000", "has_code": True})
        sent = self.till.get("/api/v1/sync/pull/").data["refund_rule"]
        # The very hash web/src/db/pin.ts makes, so the till checks it with the line down.
        self.assertEqual(sent["code_hash"], hashlib.pbkdf2_hmac("sha256", b"246810", bytes.fromhex(sent["code_salt"]), 150_000).hex())
        self.assertEqual(sent["limit_minor"], "5000")
        for client, url in ((APIClient(), "/api/v1/public/r/"), (self.manager, "/api/v1/profile/"), (self.manager, RULE)):
            answer = json.dumps(client.get(url).data, default=str)
            self.assertNotIn(sent["code_hash"], answer)
            self.assertNotIn("246810", answer)

    def test_a_limit_needs_a_code_and_the_code_outlives_a_new_limit(self):
        self.assertEqual(self.rule(limit_minor="0").status_code, 400)
        for wrong in ("12345", "abcdef", "1234567890123"):
            self.assertEqual(self.rule(limit_minor="0", code=wrong).status_code, 400, wrong)
        self.rule(limit_minor="0", code="246810")
        before = self.till.get("/api/v1/sync/pull/").data["refund_rule"]["code_hash"]
        self.assertEqual(self.rule(limit_minor="9000").data["limit_minor"], "9000")
        self.assertEqual(self.till.get("/api/v1/sync/pull/").data["refund_rule"]["code_hash"], before)
        self.assertEqual(self.rule(limit_minor=None).data, {"limit_minor": None, "has_code": False})
        self.assertIsNone(self.till.get("/api/v1/sync/pull/").data["refund_rule"])

    def test_only_a_manager_sets_it(self):
        make_manager(branch=self.branch, username="cashier", role="cashier")
        cashier = APIClient()
        cashier.post("/api/v1/auth/login/", {"username": "cashier", "password": "correct-horse-battery"}, format="json")
        self.assertEqual(cashier.post(RULE, {"limit_minor": None}, format="json").status_code, 403)

    def test_one_without_the_code_is_taken_and_said(self):
        # The money has already left the drawer: refusing the record would only hide it.
        self.rule(limit_minor="5000", code="246810")
        self.push("order", self.order)
        for payload in (self.refund(4_000), self.refund(2_000), self.refund(3_000, approved=True)):
            self.assertEqual(self.push("refund", payload)["status"], "accepted")
        # The second is small, but the bill has then given back more than the limit.
        self.assertEqual(list(Refund.objects.order_by("taken_at").values_list("approved", flat=True)), [None, False, True])
        rows = self.manager.get("/api/v1/reports/refunds/").data["results"]
        self.assertEqual([row["approved"] for row in rows], [True, False, None])


del Base  # Its own tests run in their own file.
