"""Tumble Points wallet: points are awarded once per completed, cash-paid booking.

Redemption uses the same ledger in the next stage of Issue #68. This stage does NOT
change checkout charges or cancellation rules.
"""
from decimal import Decimal, ROUND_DOWN

from flask import Blueprint

if __package__:
    from .bookings import (
        BookingError, booking_error, booking_transaction, database_now,
        get_booking_tenant, require_resident_id, settle_bookings, utc_iso,
    )
else:
    from bookings import (
        BookingError, booking_error, booking_transaction, database_now,
        get_booking_tenant, require_resident_id, settle_bookings, utc_iso,
    )

rewards = Blueprint('rewards', __name__, url_prefix='/api/resident')
rewards.register_error_handler(BookingError, booking_error)


@rewards.after_request
def prevent_wallet_caching(response):
    response.headers['Cache-Control'] = 'no-store'
    return response


def points_for_payment(amount):
    """10 whole points per $1, rounding DOWN per machine booking."""
    return int((Decimal(str(amount)) * Decimal('10')).to_integral_value(rounding=ROUND_DOWN))


def award_completed_bookings(cursor, tenant_id, now):
    """Called under a tenant-row FOR UPDATE lock in the caller's transaction.

    Applies to eligible historical completed bookings as well, once per booking.
    An entire points-assisted checkout is ineligible for further earnings.
    """
    cursor.execute(
        """
        SELECT b.booking_id, p.amount
        FROM booking AS b
        JOIN payment AS p ON p.booking_id = b.booking_id
        WHERE b.tenant_id = %s AND b.status = 'completed'
          AND p.payment_status = 'paid' AND p.paid_at IS NOT NULL
          AND p.points_redeemed = 0
          AND (b.checkout_id IS NULL OR NOT EXISTS (
              SELECT 1 FROM booking AS sibling
              JOIN payment AS sibling_payment ON sibling_payment.booking_id = sibling.booking_id
              WHERE sibling.tenant_id = b.tenant_id AND sibling.checkout_id = b.checkout_id
                AND sibling_payment.points_redeemed > 0
          ))
          AND NOT EXISTS (
              SELECT 1 FROM tenant_points_ledger AS l
              WHERE l.booking_id = b.booking_id AND l.event = 'earned'
          )
        ORDER BY b.booking_id
        """,
        (tenant_id,),
    )
    for row in cursor.fetchall():
        earned = points_for_payment(row['amount'])
        if earned:
            cursor.execute(
                """
                INSERT INTO tenant_points_ledger
                    (tenant_id, booking_id, event, points_delta, created_at)
                VALUES (%s, %s, 'earned', %s, %s)
                """,
                (tenant_id, row['booking_id'], earned, now),
            )


def point_balance(cursor, tenant_id):
    cursor.execute(
        "SELECT COALESCE(SUM(points_delta), 0) AS points "
        "FROM tenant_points_ledger WHERE tenant_id = %s",
        (tenant_id,),
    )
    return int(cursor.fetchone()['points'])


@rewards.get('/points')
def get_tumble_points():
    tenant_id = require_resident_id()
    with booking_transaction() as cursor:
        # Tenant lock serializes earning with future redemptions and other reads.
        get_booking_tenant(cursor, tenant_id, lock=True, missing_status=401)
        now = database_now(cursor)
        settle_bookings(cursor, now, tenant_id=tenant_id)
        award_completed_bookings(cursor, tenant_id, now)
        balance = point_balance(cursor, tenant_id)
        cursor.execute(
            """
            SELECT l.booking_id, l.event, l.points_delta, l.created_at
            FROM tenant_points_ledger AS l
            WHERE l.tenant_id = %s
            ORDER BY l.created_at DESC, l.entry_id DESC
            LIMIT 8
            """,
            (tenant_id,),
        )
        activity = [
            {
                'booking_id': row['booking_id'],
                'event': row['event'],
                'points': row['points_delta'],
                'created_at': utc_iso(row['created_at']),
            }
            for row in cursor.fetchall()
        ]
    return {'balance': balance, 'discount_value': format(Decimal(balance) / 100, '.2f'),
            'activity': activity}


def allocate_redemption(amounts, points):
    """Allocate point cents across booking lines in order, without overflow.

    Payment.amount remains the original list price. A points balance represents
    signed ledger entries, and each point is one cent of checkout discount.
    """
    if type(points) is not int or points < 0:
        raise ValueError('points must be a nonnegative integer')
    remaining = points
    result = []
    for amount in amounts:
        cents = int((Decimal(str(amount)) * 100).to_integral_value())
        used = min(remaining, cents)
        result.append(used)
        remaining -= used
    if remaining:
        raise ValueError('points exceed purchase price')
    return result
