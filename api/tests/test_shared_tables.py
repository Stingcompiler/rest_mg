"""A table with a bill on one till is busy on the others (batch 86)."""
from __future__ import annotations

from datetime import timedelta

from django.utils import timezone

from apps.orders.models import Order
from tests.test_branch_isolation import order_payload
from tests.test_messages_and_status import StatusSignalTestCase


class SharedTableTests(StatusSignalTestCase):
    def tables(self, client):
        return client.get("/api/v1/sync/pull/").data["busy_tables"]

    def test_a_sent_bill_holds_its_table_until_it_is_closed(self):
        till = self.device(self.a)
        bill = {**order_payload(status="sent"), "table_name": "5"}
        self.push(till, "order", bill)
        self.push(till, "order", order_payload(status="sent"))  # No table: nothing to say.
        row, = self.tables(self.device(self.a))
        self.assertEqual((row["id"], row["table"], row["number"], row["cashier"]),
                         (bill["id"], "5", bill["number"], bill.get("cashier_name", "")))
        self.assertEqual(self.tables(self.device(self.b)), [], "another branch's tables are its own")
        Order.objects.filter(id=bill["id"]).update(status=Order.Status.CLOSED)
        self.assertEqual(self.tables(self.device(self.a)), [])

    def test_a_bill_forgotten_on_a_dead_tablet_does_not_hold_a_table_for_ever(self):
        till = self.device(self.a)
        bill = {**order_payload(status="sent"), "table_name": "5"}
        self.push(till, "order", bill)
        Order.objects.filter(id=bill["id"]).update(opened_at=timezone.now() - timedelta(hours=17))
        self.assertEqual(self.tables(till), [])
