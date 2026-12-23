"""One key for one transfer reference, however it was typed (batch 73).

A cashier reads the reference off a customer's phone: spaces, dashes, letter
case and Arabic digits vary, the transaction does not. The till has the same
rule (web/src/domain/reference.ts).
"""
from __future__ import annotations

import unicodedata


def reference_key(raw: str | None) -> str:
    kept = []
    for char in raw or "":
        digit = unicodedata.digit(char, None)
        if digit is not None:
            kept.append(str(digit))
        elif char.isalnum():
            kept.append(char.upper())
    return "".join(kept)[:80]
