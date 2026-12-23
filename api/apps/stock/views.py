"""The main materials: what came in, what was wasted, what was counted. Managers only.

    used = the count before + received − thrown away − this count

A figure below zero means a delivery was not written down or a count was wrong.
It is shown as it is: hiding it would hide the mistake.
"""
from __future__ import annotations

import uuid
from decimal import Decimal

from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from rest_framework import serializers, status, viewsets
from rest_framework.response import Response

from apps.accounts.authentication import CookieJWTAuthentication
from apps.accounts.permissions import IsManager
from apps.audit import services as audit
from apps.audit.models import AuditLog
from apps.core.fields import MoneyField
from apps.core.scoping import can_change, not_found, shared_record, visible
from apps.stock.models import Material, StockEntry

Kind = StockEntry.Kind
HISTORY_LINES = 100


class MaterialSerializer(serializers.Serializer):
    name = serializers.CharField(max_length=80)
    unit = serializers.CharField(max_length=20)
    cost_minor = MoneyField(required=False, allow_null=True)


class EntrySerializer(serializers.Serializer):
    id = serializers.UUIDField()
    material_id = serializers.UUIDField()
    kind = serializers.ChoiceField(choices=Kind.choices)
    qty = serializers.DecimalField(max_digits=10, decimal_places=3, min_value=Decimal(0))
    note = serializers.CharField(max_length=120, required=False, allow_blank=True, default="")
    taken_at = serializers.DateTimeField()

    def validate(self, attrs):
        # Nothing left is a real count; nothing received is not a delivery.
        if attrs["kind"] != Kind.COUNT and attrs["qty"] == 0:
            raise serializers.ValidationError({"qty": "Must be more than zero."})
        return attrs


class EntriesSerializer(serializers.Serializer):
    entries = EntrySerializer(many=True, allow_empty=False, max_length=100)


def _shown(qty) -> str | None:
    return None if qty is None else format(Decimal(qty).normalize() + 0, "f")


def _moved(entries, after, until=None) -> Decimal:
    """Received less thrown away, later than one count and no later than the next."""
    rows = entries.filter(is_void=False, taken_at__gt=after).exclude(kind=Kind.COUNT)
    if until is not None:
        rows = rows.filter(taken_at__lte=until)
    totals = {row["kind"]: row["total"] for row in rows.order_by().values("kind").annotate(total=Sum("qty"))}
    return totals.get(Kind.RECEIVED, Decimal(0)) - totals.get(Kind.WASTE, Decimal(0))


def _row(material) -> dict:
    counts = list(material.entries.filter(kind=Kind.COUNT, is_void=False).order_by("-taken_at")[:2])
    last = counts[0] if counts else None
    before = counts[1] if len(counts) > 1 else None
    used = before.qty + _moved(material.entries, before.taken_at, last.taken_at) - last.qty if before else None
    return {
        "id": str(material.id),
        "name": material.name,
        "unit": material.unit,
        "cost_minor": None if material.cost_minor is None else str(material.cost_minor),
        "last_count": None if last is None else {"qty": _shown(last.qty), "at": last.taken_at},
        "previous_count_at": before.taken_at if before else None,
        "used": _shown(used),
        "used_cost_minor": None if used is None or material.cost_minor is None else str(round(used * material.cost_minor)),
        # What should be there now if nothing had been cooked since the count.
        "expected": _shown(last.qty + _moved(material.entries, last.taken_at)) if last else None,
    }


class StockViewSet(viewsets.ViewSet):
    authentication_classes = [CookieJWTAuthentication]
    permission_classes = [IsManager]

    def _find(self, request, pk):
        try:
            material_id = uuid.UUID(str(pk))
        except ValueError:
            return None
        return visible(Material.objects.all(), request.user, shared=True).filter(id=material_id).first()

    def list(self, request):
        materials = visible(Material.objects.filter(is_active=True), request.user, shared=True)
        return Response({"materials": [_row(material) for material in materials]})

    def create(self, request):
        payload = MaterialSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        now = timezone.now()
        material = Material.objects.create(
            id=uuid.uuid4(), branch=request.user.branch, created_at=now, updated_at=now, **payload.validated_data
        )
        self._log(request, AuditLog.Action.MATERIAL_CREATED, material)
        return Response(_row(material), status=status.HTTP_201_CREATED)

    def update(self, request, pk=None):
        material = self._find(request, pk)
        if material is None:
            return not_found("Unknown material.")
        if not can_change(material, request.user):
            return shared_record()
        payload = MaterialSerializer(data=request.data, partial=True)
        payload.is_valid(raise_exception=True)
        changes = {}
        for field, value in payload.validated_data.items():
            before = getattr(material, field)
            if before != value:
                changes[field] = ["" if side is None else str(side) for side in (before, value)]
                setattr(material, field, value)
        if changes:
            material.updated_at = timezone.now()
            material.save()
            self._log(request, AuditLog.Action.MATERIAL_UPDATED, material, changes)
        return Response(_row(material))

    def destroy(self, request, pk=None):
        """Leaves the list; what was counted of it stays."""
        material = self._find(request, pk)
        if material is None:
            return not_found("Unknown material.")
        if not can_change(material, request.user):
            return shared_record()
        if material.is_active:
            material.is_active = False
            material.save(update_fields=["is_active", "server_updated_at"])
            self._log(request, AuditLog.Action.MATERIAL_RETIRED, material)
        return Response(status=status.HTTP_204_NO_CONTENT)

    def record(self, request):
        """A whole count, or one delivery. All of it is saved or none, and once."""
        payload = EntriesSerializer(data=request.data)
        payload.is_valid(raise_exception=True)
        rows = payload.validated_data["entries"]
        wanted = {row["material_id"] for row in rows}
        materials = {
            material.id: material
            for material in visible(Material.objects.filter(id__in=wanted, is_active=True), request.user, shared=True)
        }
        if len(materials) != len(wanted):
            raise serializers.ValidationError({"entries": "Unknown material."})
        now = timezone.now()
        who = getattr(request.user, "display_name", "") or request.user.username
        with transaction.atomic():
            StockEntry.objects.bulk_create(
                [
                    StockEntry(
                        id=row["id"], branch=materials[row["material_id"]].branch, material=materials[row["material_id"]],
                        kind=row["kind"], qty=row["qty"], note=row["note"].strip(), taken_at=row["taken_at"],
                        recorded_by_name=who, created_at=now, updated_at=now,
                    )
                    for row in rows
                ],
                # The answer to an earlier try may have been lost: the same id is the same entry.
                ignore_conflicts=True,
            )
        return Response({"materials": [_row(material) for material in materials.values()]}, status=status.HTTP_201_CREATED)

    def void(self, request, pk=None):
        entry = visible(StockEntry.objects.select_related("material"), request.user, shared=True).filter(id=pk).first()
        if entry is None:
            return not_found("Unknown entry.")
        if not entry.is_void:
            entry.is_void = True
            entry.updated_at = timezone.now()
            entry.save(update_fields=["is_void", "updated_at", "server_updated_at"])
            self._log(request, AuditLog.Action.MATERIAL_STRUCK, entry.material, {"entry": entry.kind, "qty": _shown(entry.qty)})
        return Response(_row(entry.material))

    def history(self, request, pk=None):
        """The latest entries, newest first; each count with what was used up to it."""
        material = self._find(request, pk)
        if material is None:
            return not_found("Unknown material.")
        lines, held = [], None
        for entry in material.entries.order_by("taken_at", "server_created_at"):
            used = None
            if not entry.is_void:
                if entry.kind == Kind.COUNT:
                    used, held = (None if held is None else held - entry.qty), entry.qty
                elif held is not None:
                    held += entry.qty if entry.kind == Kind.RECEIVED else -entry.qty
            lines.append({
                "id": str(entry.id),
                "kind": entry.kind,
                "qty": _shown(entry.qty),
                "note": entry.note,
                "at": entry.taken_at,
                "by": entry.recorded_by_name,
                "is_void": entry.is_void,
                "used": _shown(used),
            })
        return Response({"results": lines[::-1][:HISTORY_LINES]})

    def _log(self, request, action, material, metadata=None):
        audit.record(action=action, actor=request.user, target=material, target_label=material.name, metadata=metadata or {})
