"""Scheduled maintenance refunds, using the disposable booking test schema."""

from datetime import timedelta

import pytest

from backend.tests.test_bookings import (  # noqa: F401
    checkout_body,
    database,
    future_start,
    machine_manager,
    seed_reward_balance,
    signed_in_client,
    test_database,
    utc_stamp,
)


@pytest.fixture(autouse=True)
def maintenance_cleanup(database):
    yield
    database.execute("DELETE FROM maintenance_window")
    database.execute("DELETE FROM announcement")


def book_with_points(start, points):
    paid = signed_in_client().post("/api/checkout", json={**checkout_body(start), "points_to_redeem": points})
    assert paid.status_code == 201, paid.json
    return paid.json["bookings"][0]["booking_id"]


def schedule(manager, start, end, machine_id=1):
    return manager.post(
        f"/api/manager/machines/{machine_id}/maintenance-windows",
        json={"start_at": utc_stamp(start), "end_at": utc_stamp(end)},
    )


def cancellation(database, booking_id):
    database.execute(
        """
        SELECT b.status, c.reason, c.refund_percent, c.refund_amount, p.payment_status,
               (SELECT points_delta FROM tenant_points_ledger
                WHERE booking_id = b.booking_id AND event = 'returned') AS points_returned
        FROM booking AS b
        JOIN payment AS p ON p.booking_id = b.booking_id
        LEFT JOIN booking_cancellation AS c ON c.booking_id = b.booking_id
        WHERE b.booking_id = %s
        """,
        (booking_id,),
    )
    return database.fetchone()


@pytest.mark.parametrize(("points", "cash"), [(100, "1.50"), (250, "0.00")])
def test_maintenance_refunds_cash_paid_and_returns_points(database, machine_manager, future_start, points, cash):
    seed_reward_balance(database, points)
    booking_id = book_with_points(future_start, points)

    result = schedule(machine_manager, future_start - timedelta(hours=1), future_start + timedelta(hours=1))
    assert result.status_code == 201, result.json
    assert result.json == {"cancelled_count": 1, "refund_total": cash}

    row = cancellation(database, booking_id)
    assert row["status"] == "cancelled"
    assert row["reason"] == "maintenance"
    # A points-funded booking is still a full refund, not 0%.
    assert row["refund_percent"] == 100
    assert format(row["refund_amount"], ".2f") == cash
    assert row["payment_status"] == "refunded"
    assert row["points_returned"] == points


def test_maintenance_leaves_bookings_outside_the_window(database, machine_manager, future_start):
    seed_reward_balance(database, 100)
    booking_id = book_with_points(future_start, 100)

    later = future_start + timedelta(hours=3)
    result = schedule(machine_manager, later, later + timedelta(hours=1))
    assert result.json == {"cancelled_count": 0, "refund_total": "0.00"}

    row = cancellation(database, booking_id)
    assert row["status"] == "booked"
    assert row["points_returned"] is None
