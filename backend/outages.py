"""Cancel reservations when a machine is taken out of service."""

from decimal import Decimal

if __package__:
    from .bookings import BookingError, database_now, machine_out_of_service, settle_bookings
else:
    from bookings import BookingError, database_now, machine_out_of_service, settle_bookings


def cancel_machine_bookings(cursor, machine, reason, *, expected_count=None):
    """Run inside the caller's transaction with the machine already locked."""
    machine_id = machine["machine_id"]
    now = database_now(cursor)
    settle_bookings(cursor, now, machine_ids=[machine_id])
    cursor.execute(
        """
        SELECT b.booking_id, b.tenant_id, p.payment_status,
               COALESCE(p.points_redeemed, 0) AS points_redeemed,
               CASE WHEN p.payment_status = 'paid'
                    THEN p.amount - COALESCE(p.points_redeemed, 0) / 100 ELSE 0 END AS refund
        FROM booking AS b
        LEFT JOIN payment AS p ON p.booking_id = b.booking_id
        WHERE b.machine_id = %s AND b.status = 'booked'
        ORDER BY b.booking_id FOR UPDATE
        """,
        (machine_id,),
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
        cursor.executemany(
            """
            INSERT INTO booking_cancellation (booking_id, cancelled_at, reason, refund_percent, refund_amount)
            VALUES (%s, %s, %s, %s, %s)
            """,
            [(row["booking_id"], now, reason, 100 if row["payment_status"] == "paid" else 0, row["refund"]) for row in rows],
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
        cursor.execute(
            """
            UPDATE payment AS p JOIN booking AS b ON b.booking_id = p.booking_id
            SET p.payment_status = 'refunded'
            WHERE b.machine_id = %s AND b.status = 'booked' AND p.payment_status = 'paid' AND p.amount > 0
            """,
            (machine_id,),
        )
        cursor.execute(
            "UPDATE booking SET status = 'cancelled' WHERE machine_id = %s AND status = 'booked'",
            (machine_id,),
        )

    cursor.execute(
        "DELETE FROM booking_hold WHERE machine_id = %s AND expires_at > %s",
        (machine_id, now),
    )
    return {
        "cancelled_count": len(rows),
        "refund_total": format(sum((row["refund"] for row in rows), Decimal("0.00")), ".2f"),
        "released_holds": cursor.rowcount,
    }
