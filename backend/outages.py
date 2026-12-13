"""Cancel reservations when a machine is taken out of service."""

from decimal import Decimal

if __package__:
    from .bookings import BookingError, database_now, machine_out_of_service, settle_bookings
    from .notifications import cancellation_message
else:
    from bookings import BookingError, database_now, machine_out_of_service, settle_bookings
    from notifications import cancellation_message


def cancel_machine_bookings(cursor, machine, reason, *, expected_count=None, window=None):
    """Run inside the caller's transaction with the machine already locked.

    window=(start_at, end_at) limits this to the bookings and holds overlapping
    that time, as for scheduled maintenance. Without it, every booking is cancelled.
    """
    machine_id = machine["machine_id"]
    now = database_now(cursor)
    settle_bookings(cursor, now, machine_ids=[machine_id])
    overlap = ""
    params = [machine_id]
    if window is not None:
        overlap = " AND b.start_at < %s AND b.end_at > %s"
        params += [window[1], window[0]]
    cursor.execute(
        f"""
        SELECT b.booking_id, b.tenant_id, p.payment_status,
               COALESCE(p.points_redeemed, 0) AS points_redeemed,
               CASE WHEN p.payment_status = 'paid'
                    THEN p.amount - COALESCE(p.points_redeemed, 0) / 100 ELSE 0 END AS refund
        FROM booking AS b
        LEFT JOIN payment AS p ON p.booking_id = b.booking_id
        WHERE b.machine_id = %s AND b.status = 'booked'{overlap}
        ORDER BY b.booking_id FOR UPDATE
        """,
        tuple(params),
    )
    rows = cursor.fetchall()
    retry = not rows and machine_out_of_service(machine)
    if expected_count is not None and expected_count != len(rows) and not retry:
        raise BookingError(
            "The reservation count changed. Review the machine again.",
            409,
            code="outage_changed",
        )

    # Keep the original payment amount, paid_at and check-in timestamps for history.
    if rows:
        # The machine is already locked. Inserting into notification here would
        # lock the tenant via its FK, reversing the check-in lock order. Record
        # the message with its refund and let the resident's bell deliver it.
        cancellations = []
        for row in rows:
            paid = row["payment_status"] == "paid"
            message = cancellation_message(
                machine["type"], machine_id, row["refund"], row["points_redeemed"] if paid else 0, reason,
            )
            cancellations.append((row["booking_id"], now, reason, 100 if paid else 0, row["refund"], message))
        cursor.executemany(
            """
            INSERT INTO booking_cancellation
                (booking_id, cancelled_at, reason, refund_percent, refund_amount, notification_body)
            VALUES (%s, %s, %s, %s, %s, %s)
            """,
            cancellations,
        )
        # An outage cancels the cycle, so restore every redeemed point.
        # The booked-status filter makes this idempotent on retries.
        restored = [(row["tenant_id"], row["booking_id"], int(row["points_redeemed"]), now)
                    for row in rows if row["payment_status"] == "paid" and row["points_redeemed"]]
        if restored:
            cursor.executemany(
                "INSERT INTO tenant_points_ledger (tenant_id, booking_id, event, points_delta, created_at) "
                "VALUES (%s, %s, 'returned', %s, %s)", restored,
            )
        booking_ids = [row["booking_id"] for row in rows]
        placeholders = ", ".join(["%s"] * len(booking_ids))
        cursor.execute(
            f"""
            UPDATE payment SET payment_status = 'refunded'
            WHERE booking_id IN ({placeholders}) AND payment_status = 'paid' AND amount > 0
            """,
            tuple(booking_ids),
        )
        cursor.execute(
            f"UPDATE booking SET status = 'cancelled' WHERE booking_id IN ({placeholders}) AND status = 'booked'",
            tuple(booking_ids),
        )

    if window is None:
        cursor.execute(
            "DELETE FROM booking_hold WHERE machine_id = %s AND expires_at > %s",
            (machine_id, now),
        )
    else:
        cursor.execute(
            "DELETE FROM booking_hold WHERE machine_id = %s AND expires_at > %s AND start_at < %s AND end_at > %s",
            (machine_id, now, window[1], window[0]),
        )
    released_holds = cursor.rowcount
    if __package__:
        from .waitlist import release_machine_offers
    else:
        from waitlist import release_machine_offers
    release_machine_offers(cursor, machine_id, window)
    return {
        "cancelled_count": len(rows),
        "refund_total": format(sum((row["refund"] for row in rows), Decimal("0.00")), ".2f"),
        "released_holds": released_holds,
    }
