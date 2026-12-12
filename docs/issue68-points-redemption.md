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
  `amount - points_redeemed/100`. Cash refunds use cash collected; building
  revenue is 80% of retained gross value, with Tumble funding points discounts.
- Resident cancellation restores 100%, 50% or 0% of redeemed points (half-up
  rounding on the paired checkout total). The quote confirms cash AND points;
  machine-outage cancellations restore all points for affected machines.
- A cancellation with a positive points return is marked `refunded` even if
  the cash portion is zero. No changes to the existing status lifecycle.
- No database migration required for this stage: Stage 2 already created
  `payment.points_redeemed` and `tenant_points_ledger`.
- Do not run `db/reset.sql`. Do not run this installer twice.
