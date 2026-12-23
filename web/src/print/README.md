# `src/print` — thermal printing

Network thermal printers, 80mm, ESC/POS, two destinations (cashier + kitchen).
The kitchen ticket prints on send, before payment; the final receipt only once
the amount due reaches zero. The rule that shapes everything here is **persist
before print, always** — a print is never on the critical path, and a dead
printer never blocks a close.

## The transport seam

Browsers cannot open a raw TCP socket, so the real transport is a socket in the
Android app (`android/` in this repository), reached on port 9100. The till codes
against the `PrintService` interface, never a socket:

- `TcpPrintService` — the real one; hands the bytes to the app through
  `native.ts`. The addresses are the till's own setting (`printers.ts`).
- `FakePrintService` — in-memory, for a plain browser and tests.

`getPrintService()` picks by whether the app put `OrderakPrinter` in the page.

## The queue is the point

`queue.ts` is the phase's real work. A job is rendered to ESC/POS bytes and
written to IndexedDB (`printJobs`, migration v3) **before any send is attempted**:

```
order saved → job enqueued (durable) → send attempted (background)
```

If the printer is unreachable the job stays queued and is retried with
exponential backoff (2ⁿ s, capped at a minute). The pump drains on an interval
and on reconnect. `drainPrintQueue` never throws — the worst case is that a job
waits for the next run.

## Arabic: the paper is drawn

`document.ts` lays out a block model. For a real printer `raster.ts` draws it on
a canvas in the app's own face and sends the image (`GS v 0`), so joining letters
and their order never depend on a printer's firmware or code page. `escpos.ts`
adds the reset and the cut. The text renderer is what the stand-in gets, and the
fallback if drawing fails.

## Verified

Unit tests pin the queue's promises — persist-before-print, retry-and-backoff,
drain-on-recovery, and never-throws. And end to end in the browser, with the fake
transport forced offline:

- sending to the kitchen with the printer offline **did not block**; a 158-byte
  ticket was persisted to `printJobs` with `attempts: 1`, `lastError: "printer
  offline"`;
- bringing the printer back and firing a reconnect **drained the queue to zero**
  and sent the ticket;
- the decoded bytes are a real ESC/POS kitchen ticket — `ESC @`, centred
  `المطبخ`, order number, type, time, divider, cut.
