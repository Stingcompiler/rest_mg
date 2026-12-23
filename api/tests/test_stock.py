"""The few materials that cost the most, counted each day (batch 79).

Meat, chicken, oil and gas: what came in, what was thrown away, and what the
count found. What was used follows from those; there are no recipes.
"""
from __future__ import annotations

import uuid
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import ManagerUser
from tests.factories import make_branch, make_manager

URL = "/api/v1/stock/"


class StockTests(TestCase):
    def setUp(self):
        self.branch = make_branch()
        make_manager(branch=self.branch)
        make_manager(branch=self.branch, username="till", role=ManagerUser.Role.CASHIER)
        self.client = self._as("manager")
        self.meat = self.add(name="لحم", unit="كيلو", cost_minor="20000")

    def _as(self, username):
        client = APIClient()
        client.post("/api/v1/auth/login/", {"username": username, "password": "correct-horse-battery"}, format="json")
        return client

    def add(self, **body):
        return self.client.post(URL, body, format="json").data["id"]

    def record(self, *entries, client=None):
        """(kind, qty, hours ago) for the meat, saved together."""
        now = timezone.now()
        body = [
            {"id": str(uuid.uuid4()), "material_id": self.meat, "kind": kind, "qty": qty,
             "taken_at": (now - timedelta(hours=hours)).isoformat()}
            for kind, qty, hours in entries
        ]
        return (client or self.client).post(f"{URL}entries/", {"entries": body}, format="json"), body

    def row(self):
        return self.client.get(URL).data["materials"][0]

    def test_a_material_that_was_never_counted(self):
        row = self.row()
        self.assertEqual((row["name"], row["unit"], row["cost_minor"]), ("لحم", "كيلو", "20000"))
        self.assertEqual((row["last_count"], row["used"], row["expected"]), (None, None, None))

    def test_what_was_used_between_two_counts(self):
        self.record(("count", "10", 24), ("received", "5.5", 12), ("waste", "0.5", 6), ("count", "3", 0))
        row = self.row()
        self.assertEqual((row["last_count"]["qty"], row["used"], row["used_cost_minor"]), ("3", "12", "240000"))

    def test_what_should_be_there_since_the_last_count(self):
        self.record(("count", "10", 5), ("received", "4", 2), ("waste", "1", 1))
        self.assertEqual(self.row()["expected"], "13")
        self.assertIsNone(self.row()["used"])

    def test_more_than_there_could_be_shows_as_below_zero(self):
        self.record(("count", "10", 5), ("count", "12", 1))
        self.assertEqual(self.row()["used"], "-2")

    def test_the_same_entry_sent_twice_counts_once(self):
        response, body = self.record(("count", "10", 5), ("received", "4", 2))
        self.assertEqual(response.status_code, 201)
        self.client.post(f"{URL}entries/", {"entries": body}, format="json")
        self.assertEqual(self.row()["expected"], "14")

    def test_a_mistake_is_struck_not_erased(self):
        _, body = self.record(("count", "10", 5), ("received", "400", 2))
        wrong = body[1]["id"]
        self.assertEqual(self.client.post(f"{URL}entries/{wrong}/void/").status_code, 200)
        self.assertEqual(self.row()["expected"], "10")
        history = self.client.get(f"{URL}{self.meat}/history/").data["results"]
        self.assertEqual([(row["kind"], row["is_void"]) for row in history], [("received", True), ("count", False)])

    def test_the_history_says_what_each_count_used(self):
        self.record(("count", "10", 48), ("count", "7", 24), ("received", "5", 12), ("count", "4", 0))
        history = self.client.get(f"{URL}{self.meat}/history/").data["results"]
        self.assertEqual([row["used"] for row in history if row["kind"] == "count"], ["8", "3", None])

    def test_refuses_what_makes_no_sense(self):
        for kind, qty in (("received", "0"), ("count", "-1"), ("waste", "x"), ("gift", "1")):
            self.assertEqual(self.record((kind, qty, 0))[0].status_code, 400, (kind, qty))
        self.assertEqual(self.record(("count", "0", 0))[0].status_code, 201)

    def test_all_or_nothing(self):
        now = timezone.now().isoformat()
        body = [{"id": str(uuid.uuid4()), "material_id": material, "kind": "count", "qty": "1", "taken_at": now}
                for material in (self.meat, str(uuid.uuid4()))]
        self.assertEqual(self.client.post(f"{URL}entries/", {"entries": body}, format="json").status_code, 400)
        self.assertIsNone(self.row()["last_count"])

    def test_a_retired_material_leaves_the_list_and_keeps_its_history(self):
        self.record(("count", "1", 0))
        self.client.delete(f"{URL}{self.meat}/")
        self.assertEqual(self.client.get(URL).data["materials"], [])
        self.assertEqual(len(self.client.get(f"{URL}{self.meat}/history/").data["results"]), 1)

    def test_another_branch_and_the_till_cannot_reach_it(self):
        make_manager(branch=make_branch(), username="other")
        other = self._as("other")
        self.assertEqual(other.get(URL).data["materials"], [])
        self.assertEqual(self.record(("count", "1", 0), client=other)[0].status_code, 400)
        self.assertEqual(other.get(f"{URL}{self.meat}/history/").status_code, 404)
        self.assertEqual(self._as("till").get(URL).status_code, 403)
