"""Prices people can pay in notes, and what a dish costs to make (batch 75).

A 15% raise made prices like 4,025, which nobody has the change for. And with
prices moving monthly, the owner could not see which dishes had stopped paying.
"""
from __future__ import annotations

from django.test import SimpleTestCase, TestCase
from rest_framework.test import APIClient

from apps.accounts.models import ManagerUser
from apps.audit.models import AuditLog
from apps.catalog.models import PriceChange
from apps.catalog.pricing import raised_price
from apps.profiles.models import RestaurantProfile
from django.utils import timezone
from tests.factories import make_branch, make_category, make_device, make_item, make_manager

BULK = "/api/v1/catalog/items/bulk-price/"
COSTS = "/api/v1/catalog/costs/"


class RaisedPriceTests(SimpleTestCase):
    def test_rounds_to_the_note(self):
        self.assertEqual(raised_price(3_500, 15), 4_025)
        self.assertEqual(raised_price(3_500, 15, 100), 4_000)
        self.assertEqual(raised_price(3_500, 15, 500), 4_000)
        self.assertEqual(raised_price(22_000, 15, 1_000), 25_000)

    def test_a_raise_never_lowers_and_a_cut_never_raises(self):
        self.assertEqual(raised_price(2_400, 1, 1_000), 2_400)
        self.assertEqual(raised_price(900, -5, 1_000), 900)
        self.assertEqual(raised_price(400, -50, 1_000), 400)


class PricingTests(TestCase):
    def setUp(self):
        self.branch = make_branch()
        make_manager(branch=self.branch)
        make_manager(branch=self.branch, username="till", role=ManagerUser.Role.CASHIER)
        self.manager, self.cashier = self._as("manager"), self._as("till")
        self.category = make_category(branch=self.branch)
        self.item = make_item(category=self.category, branch=self.branch, price_minor=3_500)

    def _as(self, username):
        client = APIClient()
        client.post("/api/v1/auth/login/", {"username": username, "password": "correct-horse-battery"}, format="json")
        return client

    def profile(self, **extra):
        now = timezone.now()
        import uuid

        return RestaurantProfile.objects.create(
            id=uuid.uuid4(), branch=self.branch, slug="wisam", name_ar="وسام", created_at=now, updated_at=now, **extra
        )

    def test_the_bulk_raise_rounds(self):
        body = {"percent": 15, "round_to": 500, "category_id": str(self.category.id)}
        self.assertEqual(self.manager.post(BULK, body, format="json").data["changed"], 1)
        self.item.refresh_from_db()
        self.assertEqual(self.item.price_minor, 4_000)
        self.assertEqual(PriceChange.objects.get().old_price_minor, 3_500)
        self.assertTrue(AuditLog.objects.filter(action="price.bulk").exists())

    def test_only_known_steps_and_sane_percents(self):
        for body in ({"percent": 15, "round_to": 7}, {"percent": "nan"}, {"percent": -100}, {"percent": 5_000}):
            self.assertEqual(self.manager.post(BULK, body, format="json").status_code, 400, body)

    def test_the_manager_keeps_a_cost_and_sees_the_margin(self):
        self.profile()
        self.assertEqual(self.manager.post(f"{COSTS}{self.item.id}/", {"cost_minor": "2800"}, format="json").status_code, 200)
        self.manager.post(f"{COSTS}limit/", {"min_margin_percent": 30}, format="json")
        body = self.manager.get(COSTS).data
        [row] = body["items"]
        self.assertEqual((row["cost_minor"], row["margin_percent"], row["low"]), ("2800", 20, True))
        self.assertEqual((body["min_margin_percent"], body["low_count"], body["without_cost"]), (30, 1, 0))

    def test_a_dish_sold_under_its_cost_is_low_whatever_the_limit(self):
        self.manager.post(f"{COSTS}{self.item.id}/", {"cost_minor": "3600"}, format="json")
        [row] = self.manager.get(COSTS).data["items"]
        self.assertTrue(row["low"])
        self.assertLess(row["margin_percent"], 0)

    def test_a_dish_with_no_cost_is_not_judged(self):
        body = self.manager.get(COSTS).data
        self.assertEqual((body["items"][0]["margin_percent"], body["low_count"], body["without_cost"]), (None, 0, 1))
        self.manager.post(f"{COSTS}{self.item.id}/", {"cost_minor": "100"}, format="json")
        self.manager.post(f"{COSTS}{self.item.id}/", {"cost_minor": None}, format="json")
        self.assertEqual(self.manager.get(COSTS).data["without_cost"], 1)

    def test_cost_stays_with_the_managers(self):
        self.manager.post(f"{COSTS}{self.item.id}/", {"cost_minor": "2800"}, format="json")
        self.assertEqual(self.cashier.get(COSTS).status_code, 403)
        self.assertNotIn("cost_minor", self.cashier.get("/api/v1/catalog/items/").data[0])
        _, token = make_device(branch=self.branch)
        till = APIClient()
        till.credentials(HTTP_AUTHORIZATION=f"Device {token}")
        self.assertNotIn("cost_minor", till.get("/api/v1/sync/pull/").data["items"][0])
