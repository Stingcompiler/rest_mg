"""What sold, over any days the manager asks for (batch 78).

Only the till knew it, and only for today.
"""
from __future__ import annotations

import uuid
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import ManagerUser
from apps.orders.models import Order, OrderLine
from tests.factories import make_branch, make_manager, make_item

URL = "/api/v1/reports/items/"


class ItemSalesTests(TestCase):
    def setUp(self):
        self.branch = make_branch()
        make_manager(branch=self.branch)
        make_manager(branch=self.branch, username="till", role=ManagerUser.Role.CASHIER)
        self.client = self._as("manager")
        self.shawarma = make_item(branch=self.branch, name_ar="شاورما")
        self.juice = make_item(branch=self.branch, name_ar="عصير")

    def _as(self, username):
        client = APIClient()
        client.post("/api/v1/auth/login/", {"username": username, "password": "correct-horse-battery"}, format="json")
        return client

    def sell(self, *lines, days_ago=0, status="closed", branch=None):
        at = timezone.now() - timedelta(days=days_ago)
        stamps = {"created_at": at, "updated_at": at, "branch": branch or self.branch}
        order = Order.objects.create(id=uuid.uuid4(), number="1", status=status, opened_at=at,
                                     closed_at=at if status == "closed" else None, **stamps)
        for item_id, name, qty, price, void in lines:
            OrderLine.objects.create(id=uuid.uuid4(), order=order, item_id=item_id, name_ar=name, qty=qty,
                                     unit_price_minor=price, line_total_minor=qty * price, is_void=void, **stamps)

    def items(self, **params):
        return [(row["name_ar"], row["qty"], row["total_minor"]) for row in self.client.get(URL, params).data["items"]]

    def test_adds_up_each_dish_most_sold_first(self):
        self.sell((self.shawarma.id, "شاورما", 2, 5_000, False), (self.juice.id, "عصير", 5, 1_000, False))
        self.sell((self.shawarma.id, "شاورما", 1, 6_000, False))
        self.assertEqual(self.items(), [("عصير", 5, "5000"), ("شاورما", 3, "16000")])

    def test_leaves_out_struck_lines_open_bills_and_other_branches(self):
        self.sell((self.shawarma.id, "شاورما", 1, 5_000, False), (self.juice.id, "عصير", 1, 1_000, True))
        self.sell((self.juice.id, "عصير", 9, 1_000, False), status="sent")
        self.sell((self.juice.id, "عصير", 9, 1_000, False), branch=make_branch(name_ar="آخر"))
        self.assertEqual(self.items(), [("شاورما", 1, "5000")])

    def test_only_the_days_asked_for(self):
        self.sell((self.shawarma.id, "شاورما", 1, 5_000, False))
        self.sell((self.juice.id, "عصير", 1, 1_000, False), days_ago=10)
        now = timezone.now()
        window = {"from": (now - timedelta(days=11)).isoformat(), "to": (now - timedelta(days=9)).isoformat()}
        self.assertEqual(self.items(**window), [("عصير", 1, "1000")])
        self.assertEqual(self.client.get(URL, {"from": "nonsense"}).status_code, 400)

    def test_a_renamed_dish_is_one_dish_under_its_name_now(self):
        self.sell((self.shawarma.id, "شاورما قديمة", 1, 5_000, False))
        self.sell((self.shawarma.id, "شاورما", 1, 5_000, False))
        self.assertEqual(self.items(), [("شاورما", 2, "10000")])

    def test_a_dish_no_longer_on_the_menu_keeps_the_name_it_sold_under(self):
        self.sell((uuid.uuid4(), "كبدة", 1, 5_000, False), (None, "طلب خاص", 1, 2_000, False))
        self.assertEqual(sorted(row[0] for row in self.items()), ["طلب خاص", "كبدة"])

    def test_what_is_left_after_the_cost_where_it_is_known(self):
        self.shawarma.cost_minor = 3_000
        self.shawarma.save()
        self.sell((self.shawarma.id, "شاورما", 2, 5_000, False), (self.juice.id, "عصير", 1, 1_000, False))
        rows = {row["name_ar"]: row["left_minor"] for row in self.client.get(URL).data["items"]}
        self.assertEqual(rows, {"شاورما": "4000", "عصير": None})

    def test_managers_only(self):
        self.assertEqual(self._as("till").get(URL).status_code, 403)
