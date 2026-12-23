"""Sizes and add-ons with a price (batch 80).

A large and a small were two dishes on the menu, and extra cheese was a note the
cashier charged for from memory.
"""
from __future__ import annotations

import uuid
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.catalog.models import MenuItem
from apps.catalog.options import with_choice
from apps.orders.models import Order
from apps.profiles.models import RestaurantProfile
from tests.factories import make_branch, make_category, make_device, make_item, make_manager

OPTIONS = {
    "sizes": [{"name_ar": "وسط", "extra_minor": "0"}, {"name_ar": "كبير", "extra_minor": "2000"}],
    "addons": [{"name_ar": "جبنة", "extra_minor": "500"}, {"name_ar": "بطاطس", "extra_minor": "1000"}],
}


class OptionsTests(TestCase):
    def setUp(self):
        self.branch = make_branch()
        make_manager(branch=self.branch)
        self.client = APIClient()
        self.client.post("/api/v1/auth/login/", {"username": "manager", "password": "correct-horse-battery"}, format="json")
        self.category = make_category(branch=self.branch)
        self.item = make_item(category=self.category, branch=self.branch, price_minor=5_000, options=OPTIONS)
        now = timezone.now()
        RestaurantProfile.objects.create(id=uuid.uuid4(), branch=self.branch, name_ar="مطعم", slug="r", created_at=now,
                                         updated_at=now, landing_page_enabled=True, online_ordering_enabled=True)

    def save(self, **changes):
        body = {"id": str(self.item.id), "category_id": str(self.category.id), "name_ar": self.item.name_ar, "price_minor": "5000"}
        return self.client.put(f"/api/v1/catalog/items/{self.item.id}/", {**body, **changes}, format="json")

    def order(self, **line):
        body = {"customer_name": "منى", "customer_phone": "0912345678", "customer_address": "شارع ١",
                "items": [{"item_id": str(self.item.id), "qty": 2, **line}]}
        return self.client.post("/api/v1/public/order/", body, format="json")

    def till(self):
        _, token = make_device(branch=self.branch)
        client = APIClient()
        client.credentials(HTTP_AUTHORIZATION=f"Device {token}")
        return client

    # --- the menu ---------------------------------------------------------------

    def test_saved_and_sent_to_the_page_and_the_till(self):
        self.assertEqual(self.save(options=OPTIONS).data["options"], OPTIONS)
        self.assertEqual(APIClient().get("/api/v1/public/r/").data["menu"][0]["items"][0]["options"], OPTIONS)
        self.assertEqual(self.till().get("/api/v1/sync/pull/").data["items"][0]["options"], OPTIONS)

    def test_an_edit_that_does_not_mention_them_keeps_them(self):
        self.save(name_ar="اسم آخر")
        self.item.refresh_from_db()
        self.assertEqual(self.item.options, OPTIONS)

    def test_refuses_what_a_cashier_could_not_choose_from(self):
        one = {"name_ar": "كبير", "extra_minor": "0"}
        for bad in (
            {"sizes": [one]},                                   # one size is not a choice
            {"sizes": [one, one]},                              # the same name twice
            {"addons": [{"name_ar": " ", "extra_minor": "1"}]},
            {"addons": [{"name_ar": "جبنة", "extra_minor": "-1"}]},
            {"addons": [{"name_ar": "x" * 41, "extra_minor": "1"}]},
            {"addons": [{"name_ar": str(n), "extra_minor": "1"} for n in range(21)]},
            {"other": []}, [], "x",
        ):
            self.assertEqual(self.save(options=bad).status_code, 400, bad)

    # --- a line -----------------------------------------------------------------

    def test_the_line_carries_the_choice_in_its_name_and_price(self):
        self.assertEqual(with_choice(self.item, "كبير", ["بطاطس", "جبنة"]), ("شاورما لحم (كبير، جبنة، بطاطس)", 8_500))
        self.assertEqual(with_choice(self.item, "وسط", []), ("شاورما لحم (وسط)", 5_000))

    def test_an_order_from_the_page(self):
        response = self.order(size="كبير", addons=["جبنة"])
        self.assertEqual((response.status_code, response.data["total_minor"]), (201, "15000"))
        line = Order.objects.get().lines.get()
        self.assertEqual((line.name_ar, line.unit_price_minor, line.item_id), ("شاورما لحم (كبير، جبنة)", 7_500, self.item.id))

    def test_refuses_no_size_or_one_no_longer_offered(self):
        for line in ({}, {"size": "عملاق"}, {"size": "كبير", "addons": ["كافيار"]}, {"size": "كبير", "addons": ["جبنة", "جبنة"]}):
            response = self.order(**line)
            self.assertEqual((response.status_code, response.data["error"]["code"]), (409, "option_unavailable"), line)
        self.assertEqual(Order.objects.count(), 0)

    # --- raising prices -----------------------------------------------------------

    def raised(self):
        self.item.refresh_from_db()
        rows = self.item.options["sizes"] + self.item.options["addons"]
        return self.item.price_minor, [row["extra_minor"] for row in rows]

    def test_a_raise_moves_them_with_the_price(self):
        self.client.post("/api/v1/catalog/items/bulk-price/",
                         {"category_id": str(self.category.id), "percent": 20, "round_to": 100}, format="json")
        self.assertEqual(self.raised(), (6_000, ["0", "2400", "600", "1200"]))

    def push_raise(self, hours):
        at = (timezone.now() + timedelta(hours=hours)).isoformat()
        new = {"sizes": [{"name_ar": "وسط", "extra_minor": "0"}, {"name_ar": "كبير", "extra_minor": "2400"}], "addons": []}
        change = {"id": str(uuid.uuid4()), "item_id": str(self.item.id), "old_price_minor": "5000", "new_price_minor": "6000",
                  "reason": "bulk_percent", "percent": "20", "applied_at": at, "options": new}
        body = {"batch_id": str(uuid.uuid4()), "records": [{"type": "price_change", "id": change["id"], "payload": change}]}
        return self.till().post("/api/v1/sync/push/", body, format="json")

    def test_a_raise_made_on_the_till_arrives_whole(self):
        self.push_raise(hours=1)
        self.assertEqual(self.raised(), (6_000, ["0", "2400"]))

    def test_an_older_one_changes_nothing(self):
        self.push_raise(hours=-5)
        self.assertEqual(self.raised(), (5_000, ["0", "2000", "500", "1000"]))

    def test_the_default_is_no_options(self):
        self.assertEqual(make_item(category=self.category, branch=self.branch).options, {})
        self.assertEqual(MenuItem.objects.exclude(options={}).count(), 1)
