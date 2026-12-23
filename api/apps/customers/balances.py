"""What each customer owes: credit given less repayments, for many at once."""
from __future__ import annotations

from collections import defaultdict

from django.db.models import Sum

from apps.customers.models import CustomerSettlement
from apps.orders.models import Payment


def outstanding(customers) -> dict:
    """{customer id: minor units} for those of ``customers`` whose balance is not zero."""
    ids = customers.order_by().values("id")
    totals = defaultdict(int)
    given = Payment.objects.filter(method=Payment.Method.CREDIT, customer_id__in=ids)
    for row in given.order_by().values("customer_id").annotate(total=Sum("amount_minor")):
        totals[row["customer_id"]] += int(row["total"])
    repaid = CustomerSettlement.objects.filter(customer_id__in=ids)
    for row in repaid.order_by().values("customer_id").annotate(total=Sum("amount_minor")):
        totals[row["customer_id"]] -= int(row["total"])
    return {customer_id: total for customer_id, total in totals.items() if total}
