"""What sold, over any days the manager asks for (batch 78). Managers only.

Counted from closed bills, struck lines left out. A discount is given on a whole
bill, so a dish's money here is before any discount.
"""
from __future__ import annotations

from django.db.models import Max, Sum
from rest_framework import viewsets
from rest_framework.response import Response

from apps.accounts.authentication import CookieJWTAuthentication
from apps.accounts.permissions import IsManager
from apps.catalog.models import MenuItem
from apps.core.query import parse_window
from apps.orders.models import Order, OrderLine


class ItemSalesViewSet(viewsets.ViewSet):
    authentication_classes = [CookieJWTAuthentication]
    permission_classes = [IsManager]

    def list(self, request):
        window_from, window_to = parse_window(request.query_params)
        lines = OrderLine.objects.filter(order__status=Order.Status.CLOSED, is_void=False)
        if request.user.branch_id:
            lines = lines.filter(order__branch_id=request.user.branch_id)
        if window_from:
            lines = lines.filter(order__closed_at__gte=window_from)
        if window_to:
            lines = lines.filter(order__closed_at__lt=window_to)
        sold = lines.order_by().values("item_id", "name_ar").annotate(
            count=Sum("qty"), total=Sum("line_total_minor"), last=Max("order__closed_at")
        )

        # One row per dish: a dish renamed in between sold under two names. It
        # goes by its name now, or the last it sold under if it has left the menu.
        rows: dict = {}
        for line in sold:
            key = line["item_id"] or line["name_ar"]
            row = rows.setdefault(key, {"name": line["name_ar"], "last": line["last"], "qty": 0, "total": 0})
            if line["last"] >= row["last"]:
                row["name"], row["last"] = line["name_ar"], line["last"]
            row["qty"] += line["count"]
            row["total"] += int(line["total"])
        menu = {
            item.id: item
            for item in MenuItem.objects.filter(id__in=[key for key in rows if not isinstance(key, str)])
        }

        result = []
        for key, row in rows.items():
            item = menu.get(key)
            cost = item.cost_minor if item else None
            result.append({
                "id": None if isinstance(key, str) else str(key),
                "name_ar": item.name_ar if item else row["name"],
                "qty": row["qty"],
                "total_minor": str(row["total"]),
                # By the cost as estimated today, not as it was on the day.
                "left_minor": None if cost is None else str(row["total"] - cost * row["qty"]),
            })
        result.sort(key=lambda row: (-row["qty"], -int(row["total_minor"]), row["name_ar"]))
        return Response({"items": result})
