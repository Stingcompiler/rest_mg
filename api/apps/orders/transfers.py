"""Bank and wallet transfers, for the manager to check against the account (batch 73).

Nothing here talks to a bank, so nothing here can say a notification was forged.
What it can do is list every transfer once (on bills and customers' repayments
alike), flag a reference that was used before, show the ones the cashier had not
seen arrive, and keep what the manager found in the account.
"""
from __future__ import annotations

from django.db import transaction
from django.db.models import BooleanField, CharField, Count, Exists, F, OuterRef, Q, Subquery, Sum, Value
from django.db.models.functions import Coalesce
from django.utils import timezone
from rest_framework import serializers, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response

from apps.accounts.authentication import CookieJWTAuthentication
from apps.accounts.permissions import IsManager
from apps.audit import services as audit
from apps.audit.models import AuditLog
from apps.core.query import page, parse_page, parse_window
from apps.core.scoping import not_found, visible
from apps.customers.models import CustomerSettlement
from apps.orders.models import Order, Payment, TransferReview
from apps.shifts.models import Shift

METHODS = [Payment.Method.BANK, Payment.Method.WALLET]
WAITING = "waiting"
STATES = [WAITING, *TransferReview.Verdict.values]
MAX_REVIEW = 200

FIELDS = (
    "id", "kind", "method", "amount_minor", "reference", "taken_at", "unconfirmed",
    "order_number", "customer_name", "taken_by", "shift_name", "duplicate", "state", "reviewed_by", "reviewed_at",
)


def _text(value) -> Value:
    return Value(value, output_field=CharField())


def _reviewed(queryset):
    review = TransferReview.objects.filter(pk=OuterRef("pk"))
    # A reference seen on any other transfer, whenever it was: the point is a
    # confirmation shown twice, and the first time may be weeks ago.
    other_payment = Payment.objects.filter(
        method__in=METHODS, reference_key=OuterRef("reference_key"), branch_id=OuterRef("branch_id")
    ).exclude(pk=OuterRef("pk"))
    other_settlement = CustomerSettlement.objects.filter(
        method__in=METHODS, reference_key=OuterRef("reference_key"), branch_id=OuterRef("branch_id")
    ).exclude(pk=OuterRef("pk"))
    return queryset.annotate(
        state=Coalesce(Subquery(review.values("verdict")[:1]), _text(WAITING)),
        reviewed_by=Coalesce(Subquery(review.values("reviewed_by_name")[:1]), _text("")),
        reviewed_at=Subquery(review.values("reviewed_at")[:1]),
        duplicate=Exists(other_payment.filter(~Q(reference_key=""))) | Exists(other_settlement.filter(~Q(reference_key=""))),
    )


def _payments(user):
    rows = visible(Payment.objects.filter(method__in=METHODS), user).exclude(order__status=Order.Status.VOID)
    return _reviewed(rows).annotate(
        kind=_text("payment"),
        order_number=F("order__number"),
        customer_name=F("order__customer_name"),
        taken_by=F("order__cashier_name"),
        shift_name=Coalesce(F("order__shift__name"), _text("")),
    )


def _settlements(user):
    rows = visible(CustomerSettlement.objects.filter(method__in=METHODS), user)
    return _reviewed(rows).annotate(
        kind=_text("settlement"),
        order_number=_text(""),
        customer_name=F("customer__name"),
        taken_by=F("received_by_name"),
        shift_name=Coalesce(Subquery(Shift.objects.filter(pk=OuterRef("shift_ref")).values("name")[:1]), _text("")),
        unconfirmed=Value(False, output_field=BooleanField()),
    )


class ReviewSerializer(serializers.Serializer):
    ids = serializers.ListField(child=serializers.UUIDField(), allow_empty=False, max_length=MAX_REVIEW)
    state = serializers.ChoiceField(choices=STATES)


class TransferViewSet(viewsets.ViewSet):
    authentication_classes = [CookieJWTAuthentication]
    permission_classes = [IsManager]

    def list(self, request):
        window_from, window_to = parse_window(request.query_params)
        state = request.query_params.get("state") or None
        if state is not None and state not in [*STATES, "duplicate"]:
            raise serializers.ValidationError({"state": f"One of {[*STATES, 'duplicate']}."})

        sources = [_payments(request.user), _settlements(request.user)]
        shift = request.query_params.get("shift") or None
        if shift is not None:
            shift = serializers.UUIDField().run_validation(shift)
            sources = [sources[0].filter(order__shift_ref=shift), sources[1].filter(shift_ref=shift)]
        if window_from:
            sources = [rows.filter(taken_at__gte=window_from) for rows in sources]
        if window_to:
            sources = [rows.filter(taken_at__lt=window_to) for rows in sources]

        summary = {f"{name}_{unit}": 0 for name in [*STATES, "duplicate"] for unit in ("count", "minor")}
        for rows in sources:
            for row in rows.order_by().values("state").annotate(count=Count("pk"), total=Sum("amount_minor")):
                summary[f"{row['state']}_count"] += row["count"]
                summary[f"{row['state']}_minor"] += int(row["total"] or 0)
            repeated = rows.filter(duplicate=True).aggregate(count=Count("pk"), total=Sum("amount_minor"))
            summary["duplicate_count"] += repeated["count"]
            summary["duplicate_minor"] += int(repeated["total"] or 0)

        if state == "duplicate":
            sources = [rows.filter(duplicate=True) for rows in sources]
        elif state is not None:
            sources = [rows.filter(state=state) for rows in sources]
        payments, settlements = (rows.order_by().values(*FIELDS) for rows in sources)
        both = payments.union(settlements, all=True).order_by("-taken_at", "id")

        limit, offset = parse_page(request.query_params)
        rows = [
            {**row, "id": str(row["id"]), "amount_minor": str(row["amount_minor"])}
            for row in both[offset : offset + limit]
        ]
        body = page(rows, both.count(), limit, offset)
        body["summary"] = {key: str(value) if key.endswith("_minor") else value for key, value in summary.items()}
        return Response(body)

    @action(detail=False, methods=["post"])
    def review(self, request):
        """Record what the manager found in the account, for one transfer or many."""
        payload = ReviewSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        ids = set(payload.validated_data["ids"])
        state = payload.validated_data["state"]

        with transaction.atomic():
            found = {row["id"]: row for rows in (_payments(request.user), _settlements(request.user))
                     for row in rows.filter(pk__in=ids).values("id", "branch_id", "reference", "amount_minor")}
            if len(found) != len(ids):
                return not_found("Unknown transfer.")
            if state == WAITING:
                TransferReview.objects.filter(pk__in=ids).hard_delete()
            else:
                now = timezone.now()
                for transfer_id, row in found.items():
                    TransferReview.objects.update_or_create(
                        pk=transfer_id,
                        defaults={
                            "branch_id": row["branch_id"], "verdict": state, "reviewed_at": now,
                            "reviewed_by_name": request.user.display_name or request.user.username,
                            "updated_at": now,
                        },
                        create_defaults={
                            "branch_id": row["branch_id"], "verdict": state, "reviewed_at": now,
                            "reviewed_by_name": request.user.display_name or request.user.username,
                            "created_at": now, "updated_at": now,
                        },
                    )
        references = [row["reference"] for row in found.values()]
        audit.record(
            action=AuditLog.Action.TRANSFER_REVIEWED,
            actor=request.user,
            target_label=references[0] if len(references) == 1 else str(len(references)),
            metadata={
                "state": state,
                "amount_minor": str(sum(row["amount_minor"] for row in found.values())),
                "references": references[:20],
            },
        )
        return Response({"reviewed": len(found)})
