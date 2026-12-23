"""Money given back on a closed bill, for the manager to read (batch 81)."""
from __future__ import annotations

from rest_framework import viewsets
from rest_framework.response import Response

from apps.accounts.authentication import CookieJWTAuthentication
from apps.accounts.permissions import IsManager
from apps.core.query import page, parse_page, parse_window
from apps.core.scoping import visible
from apps.orders.models import Refund


class RefundViewSet(viewsets.ViewSet):
    authentication_classes = [CookieJWTAuthentication]
    permission_classes = [IsManager]

    def list(self, request):
        window_from, window_to = parse_window(request.query_params)
        refunds = visible(Refund.objects.select_related("order"), request.user)
        if window_from:
            refunds = refunds.filter(taken_at__gte=window_from)
        if window_to:
            refunds = refunds.filter(taken_at__lt=window_to)
        limit, offset = parse_page(request.query_params)
        rows = [
            {
                "id": str(refund.id),
                "order_number": refund.order.number,
                "amount_minor": str(refund.amount_minor),
                "method": refund.method,
                "reference": refund.reference,
                "reason": refund.reason,
                "by_name": refund.by_name,
                "lines": refund.lines,
                "taken_at": refund.taken_at,
            }
            for refund in refunds[offset : offset + limit]
        ]
        return Response(page(rows, refunds.count(), limit, offset))
