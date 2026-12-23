"""Delivery fees by area, how the customer will pay, and the driver's cash (batch 76).

The page charged for the food alone, so the fee was agreed by phone and never
recorded; and nobody could say which driver still held which order's money.
"""
from __future__ import annotations

import uuid

from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts.models import ManagerUser
from apps.audit.models import AuditLog
from apps.orders.models import Order, Payment
from tests.factories import envelope, make_device, make_manager, order_payload, record
from tests.test_public_order import PublicOrderTestCase

ORDER = "/api/v1/public/order/"
DRIVERS = "/api/v1/orders/drivers/"


class DeliveryTestCase(PublicOrderTestCase):
    def setUp(self):
        super().setUp()
        self.profile.delivery_areas = [
            {"name_ar": "أركويت", "fee_minor": "3000"},
            {"name_ar": "بحري", "fee_minor": "5000"},
        ]
        self.profile.save()
        make_manager(branch=self.branch)
        make_manager(branch=self.branch, username="till", role=ManagerUser.Role.CASHIER)
        make_manager(branch=self.branch, username="cook", role=ManagerUser.Role.KITCHEN)

    def as_(self, username):
        client = APIClient()
        client.post("/api/v1/auth/login/", {"username": username, "password": "correct-horse-battery"}, format="json")
        return client

    def place(self, **over):
        return self.client.post(ORDER, self.order_body(**{"customer_area": "أركويت", **over}), format="json")

    def ready(self, **over):
        order = Order.objects.get(id=self.place(**over).data["id"])
        order.delivery_status = Order.DeliveryStatus.CONFIRMED
        order.kitchen_status = Order.KitchenStatus.READY
        order.save()
        return order


class FeeTests(DeliveryTestCase):
    def test_the_areas_fee_is_added_by_the_server(self):
        response = self.place(delivery_fee_minor="1")
        self.assertEqual(response.status_code, 201)
        self.assertEqual((response.data["delivery_fee_minor"], response.data["total_minor"]), ("3000", "28000"))
        order = Order.objects.get()
        self.assertEqual((order.subtotal_minor, order.delivery_fee_minor, order.customer_area), (25_000, 3_000, "أركويت"))

    def test_an_area_not_served_is_refused(self):
        for area, code in (("أم بدة", "area_unknown"), ("", "area_required")):
            response = self.place(customer_area=area)
            self.assertEqual((response.status_code, response.data["error"]["code"]), (400, code))

    def test_a_pickup_pays_no_fee(self):
        response = self.place(fulfilment="pickup", customer_area="", customer_address="")
        self.assertEqual((response.data["delivery_fee_minor"], response.data["total_minor"]), ("0", "25000"))

    def test_with_no_areas_set_an_order_goes_through_as_before(self):
        self.profile.delivery_areas = []
        self.profile.save()
        self.assertEqual(self.place(customer_area="أي مكان").data["total_minor"], "25000")

    def test_the_manager_sets_the_areas_and_the_page_shows_them(self):
        manager = self.as_("manager")
        url = f"/api/v1/profile/{self.profile.id}/"
        body = {"id": str(self.profile.id), "slug": "mataam", "name_ar": "مطعم",
                "landing_page_enabled": True, "online_ordering_enabled": True}
        areas = [{"name_ar": " الرياض ", "fee_minor": "2500"}]
        saved = manager.put(url, {**body, "delivery_areas": areas, "transfer_details": "بنكك 1234567"}, format="json")
        self.assertEqual(saved.status_code, 200, saved.data)
        page = self.client.get("/api/v1/public/").data
        self.assertEqual(page["delivery_areas"], [{"name_ar": "الرياض", "fee_minor": "2500"}])
        self.assertEqual(page["transfer_details"], "بنكك 1234567")
        for wrong in ([{"name_ar": "", "fee_minor": "1"}], [{"name_ar": "أ", "fee_minor": "-1"}],
                      [{"name_ar": "أ", "fee_minor": "x"}], [{"name_ar": "أ", "fee_minor": "1"}] * 2):
            self.assertEqual(manager.put(url, {**body, "delivery_areas": wrong}, format="json").status_code, 400, wrong)

    def test_a_till_sends_a_delivery_with_its_fee(self):
        _, token = make_device(branch=self.branch)
        till = APIClient()
        till.credentials(HTTP_AUTHORIZATION=f"Device {token}")
        payload = order_payload()
        payload["type"] = "delivery"
        payload["delivery_fee_minor"] = "2000"
        total = int(payload["total_minor"]) + 2_000
        payload["total_minor"] = str(total)
        payment = payload["payments"][0]
        payment["amount_minor"] = str(total)
        if payment.get("tendered_minor") is not None:
            payment["tendered_minor"], payment["change_minor"] = str(total), "0"
        result = till.post("/api/v1/sync/push/", envelope(record("order", payload)), format="json")
        self.assertEqual(result.data["results"][0]["status"], "accepted", result.data)
        self.assertEqual(Order.objects.get(id=payload["id"]).delivery_fee_minor, 2_000)


class PaymentChoiceTests(DeliveryTestCase):
    def test_cash_unless_the_customer_says_otherwise(self):
        self.place()
        self.assertEqual(Order.objects.get().payment_choice, "cash")

    def test_a_transfer_is_offered_only_with_an_account_to_send_it_to(self):
        self.assertEqual(self.place(payment_choice="transfer").data["error"]["code"], "transfer_unavailable")
        self.profile.transfer_details = "بنكك 1234567"
        self.profile.save()
        self.assertEqual(self.place(payment_choice="transfer").status_code, 201)
        [row] = self.as_("till").get("/api/v1/orders/deliveries/").data["results"]
        self.assertEqual((row["payment_choice"], row["delivery_fee_minor"]), ("transfer", "3000"))


class DriverTests(DeliveryTestCase):
    def send_out(self, order, driver="عثمان", who="till"):
        return self.as_(who).post(
            f"/api/v1/orders/{order.id}/delivery-status/",
            {"delivery_status": "out_for_delivery", "driver_name": driver}, format="json",
        )

    def pay(self, order):
        now = timezone.now()
        Payment.objects.create(id=uuid.uuid4(), branch=self.branch, order=order, method="cash",
                               amount_minor=order.total_minor, taken_at=now, created_at=now, updated_at=now)
        Order.objects.filter(id=order.id).update(status=Order.Status.CLOSED)

    def test_the_driver_is_named_when_the_order_goes_out(self):
        order = self.ready()
        self.assertEqual(self.send_out(order, " عثمان ").data["driver_name"], "عثمان")
        self.assertEqual(AuditLog.objects.get(action="delivery.status").metadata["driver_name"], ["", "عثمان"])

    def test_what_each_driver_still_holds(self):
        first, second = self.ready(), self.ready()
        self.send_out(first)
        self.send_out(second)
        body = self.as_("till").get(DRIVERS).data
        [driver] = body["drivers"]
        self.assertEqual((driver["name"], driver["order_count"], driver["cash_minor"]), ("عثمان", 2, "56000"))
        self.pay(first)
        self.assertEqual(self.as_("till").get(DRIVERS).data["drivers"][0]["cash_minor"], "28000")
        self.pay(second)
        body = self.as_("till").get(DRIVERS).data
        self.assertEqual((body["drivers"], body["names"]), ([], ["عثمان"]))

    def test_a_transfer_is_not_the_drivers_cash(self):
        self.profile.transfer_details = "بنكك 1234567"
        self.profile.save()
        self.send_out(self.ready(payment_choice="transfer"))
        self.assertEqual(self.as_("till").get(DRIVERS).data["drivers"], [])

    def test_not_the_kitchens_business(self):
        self.assertEqual(self.as_("cook").get(DRIVERS).status_code, 403)
