"""What each dish costs to make, and which no longer pay (batch 75). Managers only."""
from __future__ import annotations

import uuid

from django.utils import timezone
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from apps.accounts.authentication import CookieJWTAuthentication
from apps.accounts.permissions import IsManager
from apps.audit import services as audit
from apps.audit.models import AuditLog
from apps.catalog.models import MenuItem
from apps.catalog.pricing import margin_percent
from apps.core.fields import MoneyField
from apps.core.scoping import can_change, not_found, shared_record, visible
from apps.profiles.models import RestaurantProfile


class CostSerializer(serializers.Serializer):
    cost_minor = MoneyField(allow_null=True)


class LimitSerializer(serializers.Serializer):
    min_margin_percent = serializers.IntegerField(min_value=1, max_value=95, allow_null=True)


def _profile(user):
    return visible(RestaurantProfile.objects.order_by("created_at"), user, shared=True).first()


def _row(item, limit):
    margin = margin_percent(item.price_minor, item.cost_minor)
    return {
        "id": str(item.id),
        "name_ar": item.name_ar,
        "category_ar": item.category.name_ar,
        "price_minor": str(item.price_minor),
        "cost_minor": None if item.cost_minor is None else str(item.cost_minor),
        "cost_updated_at": item.cost_updated_at,
        "margin_percent": margin,
        "low": margin is not None and margin < (limit if limit is not None else 0),
    }


class CostViewSet(viewsets.ViewSet):
    authentication_classes = [CookieJWTAuthentication]
    permission_classes = [IsManager]

    def list(self, request):
        profile = _profile(request.user)
        limit = profile.min_margin_percent if profile else None
        items = visible(MenuItem.objects.filter(is_active=True), request.user, shared=True)
        rows = [_row(item, limit) for item in items.select_related("category").order_by("category__sort", "sort", "name_ar")]
        # The dishes to act on first, worst margin at the top.
        rows.sort(key=lambda row: (not row["low"], row["margin_percent"] if row["low"] else 0))
        return Response({
            "min_margin_percent": limit,
            "low_count": sum(row["low"] for row in rows),
            "without_cost": sum(row["cost_minor"] is None for row in rows),
            "items": rows,
        })

    @action(detail=False, methods=["post"])
    def limit(self, request):
        payload = LimitSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        profile = _profile(request.user)
        if profile is None:
            return not_found("Set up the restaurant's page first.")
        if not can_change(profile, request.user):
            return shared_record()
        profile.min_margin_percent = payload.validated_data["min_margin_percent"]
        profile.save(update_fields=["min_margin_percent", "server_updated_at"])
        return Response({"min_margin_percent": profile.min_margin_percent})

    def set_cost(self, request, pk=None):
        try:
            item_id = uuid.UUID(str(pk))
        except ValueError:
            return not_found("Unknown item.")
        item = visible(MenuItem.objects.select_related("category"), request.user, shared=True).filter(id=item_id).first()
        if item is None:
            return not_found("Unknown item.")
        if not can_change(item, request.user):
            return shared_record()
        payload = CostSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        before, item.cost_minor = item.cost_minor, payload.validated_data["cost_minor"]
        item.cost_updated_at = timezone.now() if item.cost_minor is not None else None
        # Not `updated_at`: that decides whether a till's older price edit still applies.
        item.save(update_fields=["cost_minor", "cost_updated_at"])
        if before != item.cost_minor:
            shown = ["" if value is None else str(value) for value in (before, item.cost_minor)]
            audit.record(
                action=AuditLog.Action.ITEM_UPDATED, actor=request.user, target=item,
                target_label=item.name_ar, metadata={"cost_minor": shown},
            )
        profile = _profile(request.user)
        return Response(_row(item, profile.min_margin_percent if profile else None))
