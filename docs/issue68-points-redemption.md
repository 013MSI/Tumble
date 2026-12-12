# Issue #68 — Points redemption and wallet layout

- Resident Account: compact balance card alongside the account form on desktop;
  above it on mobile. The activity list is collapsed by default.
- Points earn only after a **cash-only, paid, checked-in, completed** booking;
  10 whole points per $1 (round down per machine). Forfeits/cancellations/refunds
  and any checkout that used points earn zero.
- One point is worth $0.01. Checkout offers a checkbox to apply as many points
  as possible, up to the cart subtotal. Remaining cash is handled by the existing
  simulated card flow. Fully covered orders do not need card details.
- The database decides if the resident really owns the points; it locks the
  resident row and stores redeemed ledger entries in the same transaction as the
  booking and payment. Retries with the same checkout ID cannot spend again.
- Stored `payment.amount` remains the original machine list price.
  `payment.points_redeemed` records the discount; cash collected is
  `amount - points_redeemed/100`. Reporting and cancellations use cash collected.
- Resident cancellation restores a proportional part of spent points: 100%,
  50%, or 0% following the existing refund window. This older branch does not
  include the newer automatic machine-outage cancellation workflow.
- A cancellation with a positive points return is marked `refunded` even if
  the cash portion is zero. No changes to the existing status lifecycle.
- No database migration required for this stage: Stage 2 already created
  `payment.points_redeemed` and `tenant_points_ledger`.
- Do not run `db/reset.sql`. Do not run this installer twice.
