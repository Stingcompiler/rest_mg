"""How much a customer may owe, and how long they have owed it (batch 77).

One balance hid both: a debt of last week and one of last winter read alike, and
nothing stopped a customer who had not paid from taking more.
"""
from __future__ import annotations

import uuid
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import ManagerUser
from apps.customers.models import CustomerSettlement
from apps.orders.models import Order, Payment
from tests.factories import make_branch, make_customer, make_device, make_manager

URL = "/api/v1/customers/"


class CreditTests(TestCase):
    def setUp(self):
        self.branch = make_branch()
        make_manager(branch=self.branch)
        make_manager(branch=self.branch, username="till", role=ManagerUser.Role.CASHIER)
        self.manager, self.cashier = self._as("manager"), self._as("till")
        self.ahmed = make_customer(branch=self.branch)

    def _as(self, username):
        client = APIClient()
        client.post("/api/v1/auth/login/", {"username": username, "password": "correct-horse-battery"}, format="json")
        return client

    def sell(self, customer, amount, days_ago):
        at = timezone.now() - timedelta(days=days_ago)
        stamps = {"created_at": at, "updated_at": at}
        order = Order.objects.create(id=uuid.uuid4(), branch=self.branch, number="1", status="closed",
                                     subtotal_minor=amount, total_minor=amount, opened_at=at, closed_at=at, **stamps)
        Payment.objects.create(id=uuid.uuid4(), branch=self.branch, order=order, method="credit",
                               amount_minor=amount, customer_id=customer.id, taken_at=at, **stamps)

    def repay(self, customer, amount):
        now = timezone.now()
        CustomerSettlement.objects.create(id=uuid.uuid4(), branch=self.branch, customer=customer, amount_minor=amount,
                                          taken_at=now, created_at=now, updated_at=now)

    def test_a_repayment_pays_the_oldest_debt_first(self):
        for amount, days in ((10_000, 90), (20_000, 45), (5_000, 20), (3_000, 1)):
            self.sell(self.ahmed, amount, days)
        self.repay(self.ahmed, 12_000)
        body = self.manager.get(URL).data
        aging = {"week": "3000", "month": "5000", "two_months": "18000", "older": "0"}
        [row] = body["results"]
        self.assertEqual((row["aging"], row["oldest_days"], row["balance_minor"]), (aging, 45, "26000"))
        self.assertEqual(body["aging"], aging)

    def test_nothing_owed_has_no_age(self):
        self.sell(self.ahmed, 10_000, 90)
        self.repay(self.ahmed, 10_000)
        [row] = self.manager.get(URL).data["results"]
        self.assertIsNone(row["oldest_days"])

    def test_the_late_ones_alone(self):
        mona = make_customer(branch=self.branch, name="منى")
        self.sell(self.ahmed, 1_000, 31)
        self.sell(mona, 9_000, 5)
        body = self.manager.get(URL, {"late": "true"}).data
        self.assertEqual(([row["name"] for row in body["results"]], body["total"], body["outstanding_minor"]),
                         ([self.ahmed.name], 1, "1000"))

    def limit(self, client, value):
        return client.put(f"{URL}{self.ahmed.id}/", {"credit_limit_minor": value}, format="json")

    def test_a_manager_sets_a_limit_and_the_till_hears_it(self):
        self.assertEqual(self.limit(self.manager, "50000").data["credit_limit_minor"], "50000")
        _, token = make_device(branch=self.branch)
        till = APIClient()
        till.credentials(HTTP_AUTHORIZATION=f"Device {token}")
        self.assertEqual(till.get("/api/v1/sync/pull/").data["customers"][0]["credit_limit_minor"], "50000")
        self.assertIsNone(self.limit(self.manager, None).data["credit_limit_minor"])
        self.assertEqual(self.limit(self.manager, "-1").status_code, 400)

    def test_a_cashier_cannot_raise_it(self):
        self.assertEqual(self.limit(self.cashier, "50000").status_code, 403)
        made = self.cashier.post(URL, {"name": "جديد", "credit_limit_minor": "9"}, format="json")
        self.assertEqual(made.status_code, 403)
        self.assertEqual(self.cashier.put(f"{URL}{self.ahmed.id}/", {"phone": "0912345678"}, format="json").status_code, 200)

    def test_who_is_over(self):
        self.sell(self.ahmed, 60_000, 1)
        self.limit(self.manager, "50000")
        self.assertTrue(self.manager.get(URL).data["results"][0]["over_limit"])
