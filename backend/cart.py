"""Database access for temporary, resident-owned machine reservations."""

from datetime import timedelta


MAX_MACHINES = 5
HOLD_DURATION = timedelta(minutes=5)


def read_holds(cursor, tenant_id, cart_id, now):
    cursor.execute(
        """
        SELECT h.machine_id, h.start_at, h.end_at, h.expires_at,
               m.type AS machine_type, m.cost AS amount
        FROM booking_hold AS h
        JOIN machine AS m ON m.machine_id = h.machine_id
        WHERE h.tenant_id = %s AND h.cart_id = %s AND h.expires_at > %s
        ORDER BY h.start_at, h.machine_id
        """,
        (tenant_id, cart_id, now),
    )
    return cursor.fetchall()


def remove_holds(cursor, tenant_id, cart_id, machine_id=None, start_at=None):
    query = "DELETE FROM booking_hold WHERE tenant_id = %s AND cart_id = %s"
    params = [tenant_id, cart_id]
    if machine_id is not None:
        query += " AND machine_id = %s"
        params.append(machine_id)
    if start_at is not None:
        query += " AND start_at = %s"
        params.append(start_at)
    cursor.execute(query, tuple(params))


def replace_holds(cursor, tenant_id, cart_id, reservations, now, deadline):
    # The caller has locked the tenant and machines and validated the entire replacement.
    # Expired carts never block availability, even before their owner next writes a cart.
    cursor.execute(
        "DELETE FROM booking_hold WHERE tenant_id = %s AND expires_at <= %s",
        (tenant_id, now),
    )
    remove_holds(cursor, tenant_id, cart_id)
    if reservations:
        cursor.executemany(
            """
            INSERT INTO booking_hold (tenant_id, cart_id, machine_id, start_at, end_at, expires_at)
            VALUES (%s, %s, %s, %s, %s, %s)
            """,
            [
                (tenant_id, cart_id, item["machine_id"], item["start_at"], item["end_at"], deadline)
                for item in reservations
            ],
        )
