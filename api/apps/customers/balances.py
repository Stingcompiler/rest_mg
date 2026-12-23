"""What each customer owes, and for how long, for many at once."""
from __future__ import annotations

from collections import defaultdict

from django.db.models import Sum

from apps.customers.models import CustomerSettlement
from apps.orders.models import Payment

# How long a debt has stood: (name, up to this many days). The last has no end.
AGES = (("week", 7), ("month", 30), ("two_months", 60), ("older", None))
LATE_DAYS = 30


def aging(ids, now) -> dict:
    """{customer id: {"buckets": {...}, "oldest_days": n}} for those who owe (batch 77).

    A repayment names no bill, so it pays the oldest debt first, as people
    reckon it. What is left of each sale is aged by the day of that sale.
    """
    repaid = defaultdict(int)
    for row in CustomerSettlement.objects.filter(customer_id__in=ids).order_by().values("customer_id").annotate(
        total=Sum("amount_minor")
    ):
        repaid[row["customer_id"]] = int(row["total"])
    result: dict = {}
    sales = Payment.objects.filter(method=Payment.Method.CREDIT, customer_id__in=ids).order_by("taken_at")
    for customer_id, amount, at in sales.values_list("customer_id", "amount_minor", "taken_at"):
        covered = min(repaid[customer_id], amount)
        repaid[customer_id] -= covered
        left = amount - covered
        if left <= 0:
            continue
        days = max((now - at).days, 0)
        row = result.setdefault(customer_id, {"buckets": dict.fromkeys((name for name, _ in AGES), 0), "oldest_days": days})
        row["buckets"][next(name for name, limit in AGES if limit is None or days <= limit)] += left
    return result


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
