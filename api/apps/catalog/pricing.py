"""A price moved by a percentage, rounded to a note people have (batch 75).

The till has the same rule (web/src/domain/pricing.ts); the tests share cases.
"""
from __future__ import annotations

ROUND_STEPS = (1, 100, 500, 1_000)


def raised_price(price: int, percent: float, step: int = 1) -> int:
    """The nearest multiple of ``step``, half up. Rounding never turns a raise into
    a cut, a cut into a raise, or a price into nothing: the old price stands then."""
    hundredths = round(percent * 100)
    top, bottom = price * (10_000 + hundredths), 10_000 * step
    moved = (2 * top + bottom) // (2 * bottom) * step
    if moved <= 0 or (percent > 0 and moved < price) or (percent < 0 and moved > price):
        return price
    return moved


def margin_percent(price: int, cost: int | None) -> int | None:
    """What is left of the price after the cost, as a whole percent, rounded down."""
    if cost is None or price <= 0:
        return None
    return (price - cost) * 100 // price
