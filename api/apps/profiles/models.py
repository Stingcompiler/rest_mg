"""Restaurant profile.

Stored now, rendered later. `/r/[slug]` is not built in this phase; the only
requirement is that everything the public page will need already exists here, so
building it later is a rendering job and not a migration.
"""
from __future__ import annotations

from django.db import models

from apps.core.models import BaseModel


class RestaurantProfile(BaseModel):
    slug = models.SlugField(max_length=80, unique=True)

    name_ar = models.CharField(max_length=160)
    name_en = models.CharField(max_length=160, blank=True)
    description_ar = models.CharField(max_length=300, blank=True)
    description_en = models.CharField(max_length=300, blank=True)
    address_ar = models.CharField(max_length=240, blank=True)
    address_en = models.CharField(max_length=240, blank=True)

    phone = models.CharField(max_length=32, blank=True)
    whatsapp = models.CharField(max_length=32, blank=True)
    map_url = models.URLField(blank=True)

    # The two images the landing page is built around, uploaded by the manager
    # rather than baked into the build. Both optional: the page falls back to
    # the restaurant's name in type when there is no logo, and to a plain
    # coloured band when there is no hero, so a half-filled profile still
    # publishes something presentable.
    logo = models.ImageField(upload_to="branding/", null=True, blank=True)
    hero_image = models.ImageField(upload_to="branding/", null=True, blank=True)

    # [{"day_ar": "السبت – الخميس", "day_en": "Sat – Thu", "open": "08:00", "close": "23:00"}]
    hours = models.JSONField(default=list, blank=True)
    # [{"url": "...", "alt_ar": "...", "alt_en": "...", "role": "hero|dish|map"}]
    photos = models.JSONField(default=list, blank=True)
    # [{"provider": "terhaga", "url": "...", "enabled": true}]
    delivery_links = models.JSONField(default=list, blank=True)

    # [{"name_ar": "أركويت", "fee_minor": "3000"}]: where the restaurant delivers, and
    # for how much (batch 76). Empty: anywhere, and the fee is agreed by phone.
    delivery_areas = models.JSONField(default=list, blank=True)
    # ["1", "2", "العائلات"]: what the till offers for an order eaten in (batch 82).
    tables = models.JSONField(default=list, blank=True)
    # The account a customer sends a transfer to. Shown on the page, so the page
    # offers paying by transfer only when it is set.
    transfer_details = models.CharField(max_length=240, blank=True)

    landing_page_enabled = models.BooleanField(default=False)
    # Separate from publishing: a restaurant can show its menu before it is
    # ready to collect delivery orders. Off until the manager turns it on.
    online_ordering_enabled = models.BooleanField(default=False)
    # Warn about a dish whose margin is under this (batch 75). Empty: only one sold
    # under its cost. The manager's own, so never in the profile's public answer.
    min_margin_percent = models.PositiveSmallIntegerField(null=True, blank=True)
    # A refund that takes a bill past this needs the manager's code (batch 85).
    # Empty: none does. Only the code's hash is kept, made as the till makes it
    # (web/src/db/pin.ts), so the till can check it with the line down. Managers'
    # and tills' only, so never in the profile's public answer.
    refund_limit_minor = models.BigIntegerField(null=True, blank=True)
    refund_code_hash = models.CharField(max_length=64, blank=True)
    refund_code_salt = models.CharField(max_length=32, blank=True)
    refund_rule_since = models.DateTimeField(null=True, blank=True)
    prices_updated_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["name_ar"]

    def __str__(self) -> str:
        return self.name_ar
