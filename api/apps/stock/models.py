"""The few materials that cost the most, and what was counted of them (batch 79).

Meat, chicken, oil and gas, not a recipe for every dish: a small kitchen can keep
up a count of four things each night, and those four are most of what it spends.
What was used is worked out between two counts and never stored.
"""
from __future__ import annotations

from django.db import models

from apps.core.models import BaseModel


class Material(BaseModel):
    name = models.CharField(max_length=80)
    unit = models.CharField(max_length=20)
    # What one unit costs, as the manager last wrote it.
    cost_minor = models.BigIntegerField(null=True, blank=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["created_at"]

    def __str__(self) -> str:
        return self.name


class StockEntry(BaseModel):
    """Something that came in, was thrown away, or was found by a count.

    A mistake is struck, never erased or edited, so the record says what happened.
    """

    class Kind(models.TextChoices):
        RECEIVED = "received", "Received"
        WASTE = "waste", "Thrown away"
        COUNT = "count", "Counted"

    material = models.ForeignKey(Material, on_delete=models.PROTECT, related_name="entries")
    kind = models.CharField(max_length=16, choices=Kind.choices)
    qty = models.DecimalField(max_digits=10, decimal_places=3)
    note = models.CharField(max_length=120, blank=True)
    taken_at = models.DateTimeField()
    recorded_by_name = models.CharField(max_length=80, blank=True)
    is_void = models.BooleanField(default=False)

    class Meta:
        ordering = ["-taken_at"]
        indexes = [models.Index(fields=["material", "-taken_at"])]

    def __str__(self) -> str:
        return f"{self.kind} {self.qty} {self.material.unit}"
