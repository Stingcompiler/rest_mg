"""Money given back on a closed bill, for the manager to read (batch 81)."""
from __future__ import annotations

import hashlib
import secrets

from django.utils import timezone
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from apps.accounts.authentication import CookieJWTAuthentication
from apps.accounts.permissions import IsManager
from apps.audit import services as audit
from apps.audit.models import AuditLog
from apps.core.fields import MoneyField
from apps.core.query import page, parse_page, parse_window
from apps.core.scoping import can_change, in_branch_or_shared, not_found, shared_record, visible
from apps.orders.models import Refund
from apps.profiles.models import RestaurantProfile

# web/src/db/pin.ts makes the same hash.
CODE_ITERATIONS = 150_000


class RuleSerializer(serializers.Serializer):
    limit_minor = MoneyField(allow_null=True)
    # Left out to keep the one already set.
    code = serializers.RegexField(r"^[0-9]{6,12}\Z", required=False)


def rule_for_till(profile) -> dict | None:
    """What a till needs to ask for the code and check it, or None when none is asked."""
    if profile is None or profile.refund_limit_minor is None:
        return None
    return {
        "limit_minor": str(profile.refund_limit_minor),
        "code_hash": profile.refund_code_hash,
        "code_salt": profile.refund_code_salt,
    }


def approval(order, amount_minor: int, taken_at, said: bool) -> bool | None:
    """Did this refund have the code it needed? None when it needed none.

    Never a reason to refuse it: the money has left the drawer, and a record
    turned away would only hide that. A refund from before the rule needed none.
    """
    profile = RestaurantProfile.objects.filter(in_branch_or_shared(order.branch_id)).first()
    if rule_for_till(profile) is None or taken_at < profile.refund_rule_since:
        return None
    given = sum(row.amount_minor for row in order.refunds.all())
    return said if given + amount_minor > profile.refund_limit_minor else None


def _rule(profile) -> dict:
    limit = profile.refund_limit_minor if profile else None
    return {"limit_minor": None if limit is None else str(limit), "has_code": limit is not None}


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
                "approved": refund.approved,
                "taken_at": refund.taken_at,
            }
            for refund in refunds[offset : offset + limit]
        ]
        return Response(page(rows, refunds.count(), limit, offset))

    @action(detail=False, methods=["get", "post"])
    def rule(self, request):
        profile = visible(RestaurantProfile.objects.order_by("created_at"), request.user, shared=True).first()
        if request.method == "GET":
            return Response(_rule(profile))
        payload = RuleSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        if profile is None:
            return not_found("Set up the restaurant's page first.")
        if not can_change(profile, request.user):
            return shared_record()
        limit, code = payload.validated_data["limit_minor"], payload.validated_data.get("code")
        if limit is not None and limit < 0:
            raise serializers.ValidationError({"limit_minor": "The limit cannot be negative."})
        if limit is not None and not code and not profile.refund_code_hash:
            raise serializers.ValidationError({"code": "Set the code the till will ask for."})
        if limit is None:
            profile.refund_code_hash = profile.refund_code_salt = ""
        elif code:
            salt = secrets.token_bytes(16)
            profile.refund_code_salt = salt.hex()
            profile.refund_code_hash = hashlib.pbkdf2_hmac("sha256", code.encode(), salt, CODE_ITERATIONS).hex()
        profile.refund_limit_minor = limit
        profile.refund_rule_since = None if limit is None else timezone.now()
        profile.save(update_fields=[
            "refund_limit_minor", "refund_code_hash", "refund_code_salt", "refund_rule_since", "server_updated_at",
        ])
        # Who changed it and to what limit; never the code.
        audit.record(
            action=AuditLog.Action.PROFILE_REFUNDS, actor=request.user, target=profile,
            target_label=profile.name_ar, metadata={"limit_minor": "" if limit is None else str(limit)},
        )
        return Response(_rule(profile))
