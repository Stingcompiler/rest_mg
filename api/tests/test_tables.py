"""Which table an order is for (batch 82).

The kitchen cooked for «صالة» and the waiter carried the plate around asking.
"""
from __future__ import annotations

import uuid

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.orders.models import Order
from apps.profiles.models import RestaurantProfile
from tests.factories import envelope, make_branch, make_device, make_manager, order_payload, record


class TableTests(TestCase):
    def setUp(self):
        self.branch = make_branch()
        _, token = make_device(branch=self.branch)
        self.till = APIClient()
        self.till.credentials(HTTP_AUTHORIZATION=f"Device {token}")
        now = timezone.now()
        self.profile = RestaurantProfile.objects.create(id=uuid.uuid4(), branch=self.branch, name_ar="مطعم", slug="r",
                                                        created_at=now, updated_at=now, landing_page_enabled=True)

    def login(self, role):
        make_manager(branch=self.branch, username=role, role=role)
        client = APIClient()
        client.post("/api/v1/auth/login/", {"username": role, "password": "correct-horse-battery"}, format="json")
        return client

    def push(self, payload):
        return self.till.post("/api/v1/sync/push/", envelope(record("order", payload)), format="json").data["results"][0]

    def test_the_manager_names_them_and_the_till_gets_them(self):
        manager = self.login("manager")
        url, body = f"/api/v1/profile/{self.profile.id}/", {"id": str(self.profile.id), "slug": "r", "name_ar": "مطعم"}
        saved = manager.put(url, {**body, "tables": [" 1 ", "العائلات"]}, format="json")
        self.assertEqual(saved.data["tables"], ["1", "العائلات"])
        # A save that does not mention them keeps them.
        manager.put(url, body, format="json")
        self.assertEqual(self.till.get("/api/v1/sync/pull/").data["profile"]["tables"], ["1", "العائلات"])
        self.assertNotIn("tables", APIClient().get("/api/v1/public/r/").data)
        for wrong in ([""], ["1", "1"], ["x" * 21], [str(n) for n in range(101)], "1"):
            self.assertEqual(manager.put(url, {**body, "tables": wrong}, format="json").status_code, 400, wrong)

    def test_the_kitchen_reads_it_and_follows_a_move(self):
        payload = order_payload(status="sent", payments=[]) | {"table_name": "4", "closed_at": None, "sent_at": timezone.now().isoformat()}
        self.assertEqual(self.push(payload)["status"], "accepted")
        kitchen = self.login("kitchen")
        self.assertEqual(kitchen.get("/api/v1/kitchen/tickets/").data["tickets"][0]["table_name"], "4")
        self.push(payload | {"table_name": "7"})
        self.assertEqual(kitchen.get("/api/v1/kitchen/tickets/").data["tickets"][0]["table_name"], "7")

    def test_a_till_from_before_still_sends_its_orders(self):
        self.assertEqual(self.push(order_payload())["status"], "accepted")
        self.assertEqual(Order.objects.get().table_name, "")
