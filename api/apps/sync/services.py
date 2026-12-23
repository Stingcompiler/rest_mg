"""Applying a pushed record.

Every writer here obeys the same three rules:

- **Idempotent by client uuid.** A record whose id already exists is reported as
  a duplicate and nothing is written. Retrying a batch after a dropped
  connection is the normal case, not an error. The one exception is an order
  still *live* on the device: it is pushed once when fired to the kitchen and
  again when it closes, so it is allowed to progress.
- **Never mutate what has been synced.** A closed or void order is history.
  Corrections arrive as new records that point back at what they correct.
- **One transaction per record.** A rejected record does not roll back the rest
  of the batch, so a single bad row cannot wedge a device forever.

A website order is the one order the server created rather than a till. A till
collects it (decision D2) by taking a copy, recording the payment and pushing
the bill closed — and for that order the server keeps what the customer ordered
(items, total, delivery details) and takes from the till only the money, the
cashier and the shift. See `_collect_online_order`.
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from apps.catalog.models import AvailabilityChange, MenuItem, PriceChange
from apps.customers.models import CustomerSettlement
from apps.orders.models import Order, OrderLine, Payment, Refund
from apps.orders.refunds import approval
from apps.shifts.models import CashCount, CashMovement, Shift
from apps.sync.serializers import RECORD_SERIALIZERS

ACCEPTED = "accepted"
DUPLICATE = "duplicate"
REJECTED = "rejected"


@dataclass(frozen=True)
class RecordResult:
    id: str
    status: str
    reason: Any = None

    def as_dict(self) -> dict:
        body = {"id": str(self.id), "status": self.status}
        if self.reason is not None:
            body["reason"] = self.reason
        return body


MODELS_BY_TYPE = {
    "order": Order,
    "shift": Shift,
    "price_change": PriceChange,
    "availability": AvailabilityChange,
    "settlement": CustomerSettlement,
    "refund": Refund,
}


class RecordRefused(Exception):
    """A writer's refusal with a code the till can name. A plain exception
    reaches the till as {"detail": "..."}, which it can only show as it came."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code


TERMINAL_ORDER_STATUSES = {Order.Status.CLOSED, Order.Status.VOID}


def apply_record(record: dict, device, branch=None) -> RecordResult:
    # An order is read, checked and written under one lock on its row: two
    # tills collecting the same website order at once both passed the
    # "already settled" check, and the second replaced the first's payment
    # (review of 10 October, F02). The second now waits, then sees it settled.
    if record["type"] == "order":
        with transaction.atomic():
            return _apply_record(record, device, branch, lock=True)
    return _apply_record(record, device, branch, lock=False)


def _apply_record(record: dict, device, branch, *, lock: bool) -> RecordResult:
    record_type, record_id = record["type"], record["id"]
    model = MODELS_BY_TYPE[record_type]

    rows = model.objects.select_for_update() if lock else model.objects
    existing = rows.filter(id=record_id).first()
    # A record already on the server belongs to its branch. A device or cashier
    # of another branch may not overwrite it, collect it or take it over — the
    # writer below would otherwise re-save it under the pusher's branch.
    if existing is not None and not _same_branch(existing, branch):
        return RecordResult(record_id, REJECTED, _refusal(
            "other_branch", "This record belongs to another branch.",
        ))
    online = record_type == "order" and existing is not None and existing.channel == Order.Channel.ONLINE
    if existing is not None:
        # An order fired to the kitchen is pushed while still live, then pushed
        # again when it closes. So "already seen" is not automatically a
        # duplicate for orders: a *live* one may still progress, while a closed
        # or void one is history and is never touched again.
        can_progress = (
            record_type == "order" and existing.status not in TERMINAL_ORDER_STATUSES
        )
        if not can_progress:
            # Two tills can each take a copy of the same website order. The second
            # to collect it has taken money for a bill that is already settled (or
            # cancelled); reporting that as a harmless duplicate would lose it.
            if online and _settled_differently(existing, record["payload"]):
                return RecordResult(record_id, REJECTED, _refusal(
                    "already_settled",
                    "This website order was already settled or cancelled elsewhere.",
                ))
            return RecordResult(record_id, DUPLICATE)

    serializer = RECORD_SERIALIZERS[record_type](data=record["payload"])
    if not serializer.is_valid():
        return RecordResult(record_id, REJECTED, serializer.errors)

    if online:
        refusal = _refuse_online_collection(existing, serializer.validated_data)
        if refusal is not None:
            return RecordResult(record_id, REJECTED, refusal)
        try:
            with transaction.atomic():
                _collect_online_order(serializer.validated_data, device, existing)
        except RecordRefused as refusal:
            return RecordResult(record_id, REJECTED, _refusal(refusal.code, str(refusal)))
        except Exception as exc:  # noqa: BLE001 - reported per record, never fatal to the batch
            return RecordResult(record_id, REJECTED, {"detail": str(exc)})
        return RecordResult(record_id, ACCEPTED)

    writer = {
        "order": _write_order,
        "shift": _write_shift,
        "price_change": _write_price_change,
        "availability": _write_availability,
        "settlement": _write_settlement,
        "refund": _write_refund,
    }[record_type]
    try:
        with transaction.atomic():
            writer(serializer.validated_data, device, branch, existing=existing)
    except RecordRefused as refusal:
        return RecordResult(record_id, REJECTED, _refusal(refusal.code, str(refusal)))
    except Exception as exc:  # noqa: BLE001 - reported per record, never fatal to the batch
        return RecordResult(record_id, REJECTED, {"detail": str(exc)})

    return RecordResult(record_id, ACCEPTED)


def _assert_branch_may_change(item: MenuItem, branch) -> None:
    """A branch's till changes its own branch's dishes; a shared dish is the owner's."""
    if branch is None:
        return
    if item.branch_id is None:
        raise RecordRefused("shared_record", "This dish is shared by every branch; only the owner can change it.")
    if item.branch_id != branch.id:
        raise RecordRefused("other_branch", "This menu item belongs to another branch.")


def _write_availability(
    data: dict, device, branch=None, existing: AvailabilityChange | None = None
) -> AvailabilityChange:
    item = MenuItem.objects.filter(id=data["item_id"]).first()
    if item is None:
        raise RecordRefused("item_not_found", "Unknown menu item.")
    _assert_branch_may_change(item, branch)

    change = AvailabilityChange.objects.create(
        id=data["id"],
        branch=item.branch,
        item=item,
        is_available=data["is_available"],
        source_device=device,
        changed_at=data["changed_at"],
        **_timestamps(data, data["changed_at"]),
    )
    # Last writer wins, as for prices: a stale change is kept as history but
    # does not undo a newer one.
    if item.updated_at is None or change.changed_at >= item.updated_at:
        item.is_available = change.is_available
        item.updated_at = change.changed_at
        item.save(update_fields=["is_available", "updated_at", "server_updated_at"])
    return change


def _same_branch(record, branch) -> bool:
    """Is the record the pusher's to touch? A pusher with no branch may touch all."""
    return branch is None or record.branch_id == branch.id


def _shift_in_branch(shift_ref, branch):
    """The shift an order names — only if it is in the pusher's branch."""
    shifts = Shift.objects.filter(id=shift_ref)
    if branch is not None:
        shifts = shifts.filter(branch_id=branch.id)
    return shifts.first()


def _refusal(code: str, message: str) -> dict:
    return {"code": code, "detail": message}


def _settled_differently(existing: Order, payload: dict) -> bool:
    """Does this push carry payments other than the ones the server holds?"""
    pushed = {str(payment.get("id")) for payment in payload.get("payments", [])}
    held = {str(payment_id) for payment_id in existing.payments.values_list("id", flat=True)}
    return pushed != held


def _refuse_online_collection(existing: Order, data: dict) -> dict | None:
    """Why a till's push of a website order cannot be applied, or None."""
    if data["status"] == Order.Status.VOID:
        return _refusal(
            "cancel_from_deliveries",
            "A website order is cancelled from the deliveries screen, not the till.",
        )
    if existing.delivery_status == Order.DeliveryStatus.PENDING:
        return _refusal("not_confirmed", "Confirm the website order before collecting it.")
    if existing.delivery_status == Order.DeliveryStatus.CANCELLED:
        return _refusal("already_settled", "This website order was cancelled.")
    if data["total_minor"] != existing.total_minor:
        return _refusal(
            "order_changed",
            "The till's total differs from the order the customer placed.",
        )
    return None


def _collect_online_order(data: dict, device, existing: Order) -> Order:
    """Record a till's collection of a website order.

    The customer's order is the server's own record and stays as it is: lines,
    totals, number, delivery details, the kitchen's progress. The till supplies
    the payments, the bill's status and close time, and who and which shift
    took the money.
    """
    payments = data["payments"]
    existing.payments.all().hard_delete()

    shift_ref = data.get("shift_ref")
    existing.status = data["status"]
    existing.closed_at = data.get("closed_at")
    existing.cashier_id = data.get("cashier_id")
    existing.cashier_name = data.get("cashier_name", "")
    existing.shift_ref = shift_ref
    existing.shift = _shift_in_branch(shift_ref, existing.branch) if shift_ref else None
    existing.device = device
    now = timezone.now()
    existing.updated_at = data.get("updated_at") or now
    existing.synced_at = now
    existing.save()

    _write_payments(existing, payments)
    return existing


def _assert_customer_in_scope(customer_id, branch) -> None:
    """A debt goes to a customer that exists and is the branch's own or shared.

    A credit payment's customer was only checked to be a UUID: a till of one
    branch could charge another branch's customer, or a made-up one (review
    of 10 October, F05).
    """
    if customer_id is None:
        return
    from apps.customers.models import Customer

    customers = Customer.objects.filter(id=customer_id)
    if branch is not None:
        customers = customers.filter(Q(branch_id=branch.id) | Q(branch__isnull=True))
    if not customers.exists():
        raise RecordRefused("customer_out_of_scope", "That customer does not exist or belongs to another branch.")


def _write_payments(order: Order, payments: list[dict]) -> None:
    for payment in payments:
        _assert_customer_in_scope(payment.get("customer_id"), order.branch)
    for payment in payments:
        Payment.objects.create(
            id=payment["id"],
            branch=order.branch,
            order=order,
            method=payment["method"],
            amount_minor=payment["amount_minor"],
            tendered_minor=payment.get("tendered_minor"),
            change_minor=payment.get("change_minor", 0),
            reference=payment.get("reference", ""),
            unconfirmed=payment.get("unconfirmed", False),
            customer_id=payment.get("customer_id"),
            taken_at=payment["taken_at"],
            **_timestamps(payment, payment["taken_at"]),
        )


def _timestamps(data: dict, fallback) -> dict:
    now = timezone.now()
    return {
        "created_at": data.get("created_at") or fallback or now,
        "updated_at": data.get("updated_at") or now,
        "synced_at": now,
    }


def _write_order(data: dict, device, branch=None, existing: Order | None = None) -> Order:
    lines = data.pop("lines")
    payments = data.pop("payments")
    corrects_id = data.pop("corrects_id", None)
    shift_ref = data.get("shift_ref")

    if existing is not None:
        # A live order progressing (sent → closed). Its lines and payments are
        # replaced wholesale by the device's current truth; the kitchen's own
        # `kitchen_status` is deliberately left alone, because the kitchen owns
        # that field and the tablet knows nothing about it.
        existing.lines.all().hard_delete()
        existing.payments.all().hard_delete()

    _assert_customer_in_scope(data.get("customer_id"), branch)

    order = Order(
        id=data["id"],
        branch=branch,
        device=device,
        number=data["number"],
        type=data["type"],
        status=data["status"],
        table_id=data.get("table_id"),
        table_name=data["table_name"],
        customer_id=data.get("customer_id"),
        subtotal_minor=data["subtotal_minor"],
        discount_minor=data.get("discount_minor", 0),
        delivery_fee_minor=data.get("delivery_fee_minor", 0),
        total_minor=data["total_minor"],
        opened_at=data["opened_at"],
        sent_at=data.get("sent_at"),
        kitchen_printed_at=data.get("kitchen_printed_at"),
        closed_at=data.get("closed_at"),
        cashier_id=data.get("cashier_id"),
        cashier_name=data.get("cashier_name", ""),
        shift_ref=shift_ref,
        void_reason=data.get("void_reason", ""),
        corrects_id=corrects_id if corrects_id and Order.objects.filter(id=corrects_id).exists() else None,
        **_timestamps(data, data["opened_at"]),
    )
    # The shift usually lands after its orders; link it now if it is already here,
    # otherwise the shift writer backfills.
    if shift_ref:
        order.shift = _shift_in_branch(shift_ref, branch)
    if existing is not None:
        # Carry the kitchen's own state across the re-save. Rebuilding the row
        # from the device payload would otherwise reset a ticket the kitchen had
        # already marked ready, because the tablet never sends this field.
        order.kitchen_status = existing.kitchen_status
        order.kitchen_updated_at = existing.kitchen_updated_at
        order.server_created_at = existing.server_created_at
    order.save()

    for line in lines:
        OrderLine.objects.create(
            id=line["id"],
            branch=order.branch,
            order=order,
            item_id=line.get("item_id"),
            name_ar=line["name_ar"],
            name_en=line.get("name_en", ""),
            unit_price_minor=line["unit_price_minor"],
            qty=line["qty"],
            modifiers_text=line.get("modifiers_text", ""),
            line_total_minor=line["line_total_minor"],
            is_void=line.get("is_void", False),
            void_reason=line.get("void_reason", ""),
            **_timestamps(line, order.opened_at),
        )

    _write_payments(order, payments)
    return order


def _write_shift(data: dict, device, branch=None, existing: Shift | None = None) -> Shift:
    counts = data.pop("counts")
    movements = data.pop("movements")

    shift = Shift.objects.create(
        id=data["id"],
        branch=branch,
        device=device,
        name=data.get("name", ""),
        status=data["status"],
        cashier_id=data.get("cashier_id"),
        cashier_name=data.get("cashier_name", ""),
        opened_at=data["opened_at"],
        closed_at=data.get("closed_at"),
        opening_float_minor=data.get("opening_float_minor", 0),
        expected_cash_minor=data["expected_cash_minor"],
        counted_cash_minor=data["counted_cash_minor"],
        variance_minor=data["variance_minor"],
        variance_reason=data.get("variance_reason", ""),
        **_timestamps(data, data["opened_at"]),
    )

    for row in counts:
        CashCount.objects.create(
            id=row["id"],
            branch=shift.branch,
            shift=shift,
            denomination_minor=row.get("denomination_minor"),
            label=row.get("label", ""),
            count=row.get("count", 0),
            line_total_minor=row["line_total_minor"],
            **_timestamps(row, shift.opened_at),
        )

    for row in movements:
        CashMovement.objects.create(
            id=row["id"],
            branch=shift.branch,
            shift=shift,
            kind=row["kind"],
            amount_minor=row["amount_minor"],
            note=row["note"],
            taken_at=row["taken_at"],
            is_void=row["is_void"],
            created_at=row["taken_at"],
            updated_at=row["taken_at"],
        )

    # Backfill orders that named this shift before it existed.
    orphans = Order.objects.filter(shift_ref=shift.id, shift__isnull=True)
    if branch is not None:
        orphans = orphans.filter(branch_id=branch.id)
    orphans.update(shift=shift)
    return shift


def _write_refund(data: dict, device, branch=None, existing: Refund | None = None) -> Refund:
    # Locked, so two refunds of one bill cannot both fit under what was paid.
    order = Order.objects.select_for_update().filter(id=data["order_id"]).first()
    # The bill travels in the same queue. The till keeps a refused refund and
    # sends it again, so one that came first is taken once its bill is here.
    if order is None:
        raise RecordRefused("order_not_found", "The bill has not reached the server yet.")
    if not _same_branch(order, branch):
        raise RecordRefused("other_branch", "This bill belongs to another branch.")
    if order.status != Order.Status.CLOSED:
        raise RecordRefused("order_not_closed", "Only a closed bill is refunded.")

    # Money goes back for money, and debt for debt.
    on_credit = data["method"] == Payment.Method.CREDIT
    credit = Q(method=Payment.Method.CREDIT)
    paid = order.payments.filter(credit if on_credit else ~credit)
    given = order.refunds.filter(credit if on_credit else ~credit)
    room = sum(row.amount_minor for row in paid) - sum(row.amount_minor for row in given)
    if data["amount_minor"] > room:
        raise RecordRefused("refund_exceeds", "That is more than is left of what the customer paid.")

    times = _timestamps(data, data["taken_at"])
    if on_credit:
        debt = next((row for row in paid if row.customer_id), None)
        if debt is None:
            raise RecordRefused("customer_out_of_scope", "The bill names nobody who owes it.")
        CustomerSettlement.objects.create(
            id=data["id"],
            branch=order.branch,
            customer_id=debt.customer_id,
            amount_minor=data["amount_minor"],
            method=CustomerSettlement.Method.REFUND,
            reference=order.number,
            received_by_name=data["by_name"],
            shift_ref=data.get("shift_ref"),
            taken_at=data["taken_at"],
            **times,
        )
    return Refund.objects.create(
        id=data["id"],
        branch=order.branch,
        order=order,
        amount_minor=data["amount_minor"],
        method=data["method"],
        reference=data["reference"],
        reason=data["reason"],
        lines=data["lines"],
        by_name=data["by_name"],
        shift_ref=data.get("shift_ref"),
        approved=approval(order, data["amount_minor"], data["taken_at"], data["approved"]),
        taken_at=data["taken_at"],
        **times,
    )


def _write_settlement(
    data: dict, device, branch=None, existing: CustomerSettlement | None = None
) -> CustomerSettlement:
    _assert_customer_in_scope(data["customer_id"], branch)
    return CustomerSettlement.objects.create(
        id=data["id"],
        branch=branch,
        customer_id=data["customer_id"],
        amount_minor=data["amount_minor"],
        method=data["method"],
        reference=data["reference"],
        received_by_name=data["received_by_name"],
        shift_ref=data.get("shift_ref"),
        taken_at=data["taken_at"],
        **_timestamps(data, data["taken_at"]),
    )


def _write_price_change(data: dict, device, branch=None, existing: PriceChange | None = None) -> PriceChange:
    item = MenuItem.objects.get(id=data["item_id"])
    # A tablet reprices its own branch's dishes only: not another branch's, and
    # not a dish shared by every branch, which only the owner may change.
    _assert_branch_may_change(item, branch)

    change = PriceChange.objects.create(
        id=data["id"],
        branch=item.branch,
        item=item,
        old_price_minor=data["old_price_minor"],
        new_price_minor=data["new_price_minor"],
        reason=data.get("reason", PriceChange.Reason.MANUAL),
        percent=data.get("percent"),
        source_device=device,
        applied_at=data["applied_at"],
        **_timestamps(data, data["applied_at"]),
    )

    # Last writer wins: a stale edit is recorded but does not move the price back.
    if item.updated_at is None or change.applied_at >= item.updated_at:
        item.price_minor = change.new_price_minor
        item.options = data.get("options", item.options)
        item.updated_at = change.applied_at
        item.save(update_fields=["price_minor", "options", "updated_at", "server_updated_at"])

    return change
