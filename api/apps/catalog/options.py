"""A dish's sizes and add-ons, each with what it adds to the price (batch 80).

    {"sizes": [{"name_ar": "كبير", "extra_minor": "2000"}, …], "addons": […]}

Written over the dish's own price, so a price changed at a till, offline, moves
every size with it. What was chosen goes into the line's name and price at the
moment of sale: the kitchen, the receipt and an old bill read it from there, and
none of them looks back at the menu. The till has the same rule in
web/src/domain/options.ts; the tests share cases.
"""
from __future__ import annotations

from rest_framework import serializers

from apps.catalog.pricing import raised_price

KINDS = ("sizes", "addons")
MOST = {"sizes": 8, "addons": 20}
NAME_LENGTH = 40
LINE_NAME_LENGTH = 160


class OptionUnavailable(Exception):
    """No size chosen, or something the dish no longer comes with."""


def clean_options(raw) -> dict:
    """What a manager wrote, checked. Nothing at all is stored as nothing."""
    if not isinstance(raw, dict) or set(raw) - set(KINDS):
        raise serializers.ValidationError("Options are sizes and addons.")
    cleaned = {}
    for kind in KINDS:
        rows = raw.get(kind) or []
        if not isinstance(rows, list) or len(rows) > MOST[kind]:
            raise serializers.ValidationError(f"At most {MOST[kind]} {kind}.")
        cleaned[kind] = [_clean_row(row) for row in rows]
        names = [row["name_ar"] for row in cleaned[kind]]
        if len(set(names)) != len(names):
            raise serializers.ValidationError("Each option needs its own name.")
    if len(cleaned["sizes"]) == 1:
        raise serializers.ValidationError("One size is not a choice.")
    return cleaned if any(cleaned.values()) else {}


def _clean_row(row) -> dict:
    name = row.get("name_ar") if isinstance(row, dict) else None
    extra = row.get("extra_minor") if isinstance(row, dict) else None
    if not isinstance(name, str) or not 0 < len(name.strip()) <= NAME_LENGTH:
        raise serializers.ValidationError("An option needs a short name.")
    if isinstance(extra, (bool, float)) or not str(extra).isascii() or not str(extra).isdigit() or len(str(extra)) > 15:
        raise serializers.ValidationError("What an option adds is an amount, zero or more.")
    return {"name_ar": name.strip(), "extra_minor": str(int(extra))}


def with_choice(item, size: str, addons: list[str]) -> tuple[str, int]:
    """The line's name and unit price for what was chosen."""
    options = item.options or {}
    sizes = {row["name_ar"]: row for row in options.get("sizes", [])}
    extras = {row["name_ar"]: row for row in options.get("addons", [])}
    if (sizes and size not in sizes) or (size and not sizes) or len(set(addons)) != len(addons) or set(addons) - set(extras):
        raise OptionUnavailable
    # In the menu's order, so the same choice always reads the same.
    chosen = ([sizes[size]] if sizes else []) + [row for name, row in extras.items() if name in addons]
    if not chosen:
        return item.name_ar, item.price_minor
    name = f"{item.name_ar} ({'، '.join(row['name_ar'] for row in chosen)})"
    return name[:LINE_NAME_LENGTH], item.price_minor + sum(int(row["extra_minor"]) for row in chosen)


def raised_options(options: dict, percent: float, step: int) -> dict:
    return {
        kind: [{**row, "extra_minor": str(raised_price(int(row["extra_minor"]), percent, step))} for row in rows]
        for kind, rows in (options or {}).items()
    }


def described(options: dict) -> str:
    """For the activity log: «كبير +2000، جبنة +500»."""
    rows = [row for kind in KINDS for row in (options or {}).get(kind, [])]
    return "، ".join(f"{row['name_ar']} +{row['extra_minor']}" for row in rows)
