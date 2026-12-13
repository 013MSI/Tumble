# Tumble — Pricing and Rewards Policy

**Related issue:** [#68 — Pricing + Rewards system](https://github.com/013MSI/Tumble/issues/68)
**Status:** Product specification. The pricing editor and base 20% commission are already implemented on `main`; the points wallet, earning, redemption, and refund handling in this policy are new work and must not be described as shipped until implemented and tested.

## 1. Machine pricing

- Each machine has its own manager-editable price (`machine.cost`), stored in USD with two decimal places. The existing manager machine editor and manager APIs are the source of truth; do not duplicate that functionality.
- Price changes affect **new** checkouts, not previously created reservations. At checkout, the backend locks the machines, recalculates the list total from current prices, and rejects stale client totals.
- Without a reward discount or refund, each dollar of booking price allocates **20¢ to Tumble** and **80¢ to the building**. For a $1.00 booking, Tumble's cut is $0.20 and the building share is $0.80. For a $3.50 booking, these are $0.70 and $2.80.
- The manager machine editor displays a nonbinding earnings estimate, calculated with decimal cents and rounded using half-up: `tumble_cut = round_half_up(price * 0.20, 2)`; `building_share = price - tumble_cut`.
- When adding a machine, the price field starts at **$3.50 for washers** or **$2.50 for dryers**. These are editable defaults, not enforced minimums or automatically optimized prices. Switching the type updates the default only until the manager manually edits the price. Editing an existing machine retains its saved price.

## 2. Tumble Points — earning

- **Earn rate:** 10 Tumble Points per $1.00 of eligible *cash-paid machine booking value*. Points are whole integers; calculate `floor(cash_paid_cents / 10)` **per booking**. E.g. $3.50 paid by card yields 35 points; $2.25 yields 22 points.
- Award points **only** when a paid reservation reaches the `completed` status (after a successful check-in and completed cycle). A booking that is merely purchased or scheduled does not earn points yet.
- No earned points for `forfeited`, `cancelled`, `refunded`, unpaid/pending, or any booking associated with a checkout where **any** Tumble Points were redeemed. (This all-or-nothing earning rule avoids earning new rewards from a points-assisted checkout.)
- Each eligible booking awards points **once**. A unique ledger entry per earned booking, a tenant-level transaction lock, and database transactions prevent duplicate accrual and overspending.
- Earned points never expire in the MVP. Points are not cash, cannot be withdrawn or transferred, and do not count toward the manager's commission calculation until redeemed on a booking.

## 3. Tumble Points — spending

- **Redemption rate:** 100 points = $1.00 USD discount; equivalently **1 point = $0.01**. A $3.50 cycle can be covered by 350 points; 245 points are worth $2.45.
- Residents may apply any positive whole number of their available points up to the booking's **current total in cents**. Redemption may be partial. The remaining amount is paid via the existing simulated card checkout; if the amount due is $0.00, a card is not required.
- Pricing and point availability must be **revalidated on the server** at purchase. Point redemption is recorded atomically with the booking and payment records, and uses the same checkout ID for idempotent retries. A failed checkout must not consume points.
- A checkout containing both washer and dryer applies any points across those booking lines deterministically; it must never apply more points than the combined list price.
- The original machine/list price, points applied, cash paid, and points balance must be separately available for the resident receipt/history and manager reports.

## 4. Cancellations and forfeits

- Cancellation uses the existing policy based on the earliest start of a paired checkout:

  | Time before booking | Cash refunded | Points returned |
  | --- | ---: | ---: |
  | 3 hours or more | 100% | 100% |
  | 1 hour to under 3 hours | 50% | 50% |
  | Under 1 hour, before start | 0% | 0% |

- Refund percentages are computed from server/database UTC time inside the transaction. Cash refunds are calculated from **cash actually paid**, not the original list price. Returned points are calculated from **points originally redeemed** on that booking, rounded to the nearest whole point with half-up rounding. The cash and points cancellation quote must both be confirmed; if they change, reject the stale confirmation and display an updated quote.
- Cancelled bookings do not earn points. Previously earned points are not reversed because cancellation is prohibited after a cycle has started and therefore cannot occur after normal completion.
- **Forfeited bookings earn 0 points, receive no cash refund, and receive no points back.** They are chargeable reserved slots but not completed cycles.
- A repeated cancellation must return the original recorded refund and point restoration without recording a second one.

## 5. Platform/building revenue and reward funding

- **Recommended product policy:** Tumble funds loyalty discounts. The **building receives 80% of the eligible retained machine/list value** (after any cancellation percentage); Tumble receives the remaining 20% **minus the redeemed reward discount actually retained**. This ensures a manager listing a $1.00 machine does not unexpectedly receive less than $0.80 just because the resident paid with points.
- Example: a $3.50 completed booking with 350 points redeemed has $0.00 new card payment, $2.80 attributed to the building and a $2.80 loyalty subsidy/net expense attributed to Tumble (its 70¢ commission minus the $3.50 points subsidy). This is an accounting allocation in the simulated demo, not a real payout.
- Revenue reporting must separately expose gross booking value, card cash collected, cash refunded, points redeemed, points restored, building share, and Tumble's commission/net subsidy. **Do not silently apply the existing 20%-of-cash report formula to reward-assisted bookings.** That would make the building subsidize Tumble's loyalty program.
- Existing old data without reward records is treated as an ordinary cash-paid booking. Backfill or award legacy completed-booking points only under an explicit, idempotent migration/policy; document the chosen policy in the final PR.

## 6. Resident and manager UI

**Manager → Machines → Add/Edit:** retain current machine price field, display the estimated Tumble cut (20%) and building earnings (80%) as the price changes, and optionally show a comparable-machine median as a suggested price. Use existing Tumble colors, borders, input spacing and dialog styles. Suggested values never silently overwrite a manager-entered price.

Residents can select **Tumble Points** under their name in the desktop sidebar or at the top of Account on phones and tablets. The pop-up or bottom sheet shows the balance, discount value, progress toward the next dollar and the three most recent entries. Expand the list to see up to eight entries or select one to open its booking in History. Only completed bookings paid entirely by card earn points.

**Resident → Checkout:** show available points, an accessible points control and an optional “Use available points” action, followed by itemized list price, points discount, and remaining card total. Prevent spending more than balance or booking value. Preserve checkout details through retry using the existing checkout ID. For fully points-paid purchases, hide/skip the simulated card input.

**Resident → History/Receipt:** show original booking price, applied points, cash paid, cash refund and returned points, without describing a partial refund as a full refund.

## 7. Data model and implementation safety

- Use an **append-only points ledger** with signed point deltas, tenant ID, timestamp, event type (`earned`, `redeemed`, `returned`) and booking/checkout reference; unique event keys enforce one earning per booking, one redemption per checkout and one points restoration per cancellation.
- Store points paid/points returned and cash paid separately from original `payment.amount`. Do not recalculate past prices from the current `machine.cost`.
- Do not derive a writable points balance solely from React state. Serialize checkout, cancellation and earning transactions using the existing tenant row lock; database updates and ledger inserts must commit or roll back together.
- Changes should use new, idempotently detected migration(s) in `backend/migrate_db.py`; never reset existing production/demo data simply to add the points feature.

## 8. Acceptance tests

1. Manager edits washer/dryer prices; preview shows $1.00 → $0.80 building / $0.20 Tumble; server stores new price; existing bookings retain their original price.
2. Price modification between review and payment returns `price_changed` without deducting points.
3. Completed $3.50 fully cash-paid booking earns **35 points once**, only after completion. Mere checkout earns zero.
4. Forfeited, cancelled, refunded, pending and any points-assisted checkout earn **zero** points.
5. 350 points cover a $3.50 purchase; 100 points reduce a $3.50 purchase to $2.50 in card payment.
6. Insufficient points, negative balances, malformed input and concurrent redemptions are rejected; retry with the same checkout ID does not charge or redeem twice.
7. 100% / 50% / 0% cancellations restore proportional cash and points, release slots, and refuse stale confirmations. Forfeits restore nothing.
8. Wallet and both histories show correct balances/entries after refresh and across sessions. No access to another tenant's wallet.
9. Manager reports retain the 80% building allocation when rewards subsidize purchases, and handle cash refunds/returned points.
10. Frontend lint and build pass; new unit tests and disposable MySQL integration tests pass. Mark database tests as unverified if they were skipped for local credentials.
