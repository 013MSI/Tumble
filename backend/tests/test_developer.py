"""Developer dashboard API and developer accounts (issue #86), on the disposable booking test schema."""

import pytest
from werkzeug.security import generate_password_hash

from backend.app import app
from backend.create_developer import create_developer
from backend.tests.test_bookings import database, signed_in_client, test_database

OVERVIEW = "/api/developer/overview"
PASSWORD = "dev-password-1"


def insert_paid(database, tenant_id, machine_id, hours_ago, *, status="completed", amount="2.50",
                points=0, payment_status="paid"):
    database.execute(
        """
        INSERT INTO booking (tenant_id, machine_id, start_at, end_at, status)
        VALUES (%s, %s, UTC_TIMESTAMP() - INTERVAL %s HOUR, UTC_TIMESTAMP() - INTERVAL %s HOUR + INTERVAL 30 MINUTE, %s)
        """,
        (tenant_id, machine_id, hours_ago, hours_ago, status),
    )
    booking_id = database.lastrowid
    database.execute(
        "INSERT INTO payment (booking_id, amount, points_redeemed, payment_status, paid_at)"
        " VALUES (%s, %s, %s, %s, UTC_TIMESTAMP() - INTERVAL %s HOUR)",
        (booking_id, amount, points, payment_status, hours_ago),
    )
    return booking_id


@pytest.fixture
def activity(database):
    """Two buildings with card, points-assisted, refunded and earlier-period bookings."""
    database.execute(
        "INSERT INTO tenant (tenant_id, building_id, name, email, password_hash) VALUES"
        " (4, 2, 'Second Building Resident', 'second@booking.test', 'unused')"
    )
    database.execute(
        "INSERT INTO manager (manager_id, building_id, name, email, password_hash) VALUES"
        " (201, 1, 'Dashboard Manager', 'dash-manager@booking.test', 'unused')"
    )
    database.execute("INSERT INTO manager_building (manager_id, building_id) VALUES (201, 1)")
    database.execute(
        "INSERT INTO developer (developer_id, name, email, password_hash) VALUES (1, 'Dev', 'dev@booking.test', %s)",
        (generate_password_hash(PASSWORD),),
    )
    # Building 2 joined before sign-up dates were recorded.
    database.execute("UPDATE building SET created_at = NULL WHERE building_id = 2")

    card = insert_paid(database, 2, 1, 2)                                   # $2.50 card
    points = insert_paid(database, 3, 3, 3, amount="2.00", points=100)     # $2.00 with $1.00 in points
    refunded = insert_paid(database, 2, 1, 2, status="cancelled", payment_status="refunded")
    database.execute(
        "INSERT INTO booking_cancellation (booking_id, cancelled_at, refund_percent, refund_amount)"
        " VALUES (%s, UTC_TIMESTAMP(), 50, 1.25)",
        (refunded,),
    )
    insert_paid(database, 4, 5, 1, amount="3.00")                           # Building 2, $3.00 card
    earlier = insert_paid(database, 3, 2, 9 * 24)                           # Previous 7-day period
    database.executemany(
        "INSERT INTO tenant_points_ledger (tenant_id, booking_id, event, points_delta, created_at)"
        " VALUES (%s, %s, %s, %s, UTC_TIMESTAMP())",
        [(2, card, "earned", 25), (3, earlier, "earned", 300), (3, points, "redeemed", -100)],
    )
    yield
    database.execute("DELETE FROM tenant_points_ledger")
    database.execute("DELETE FROM booking_cancellation")
    database.execute("DELETE FROM booking")
    database.execute("DELETE FROM developer")
    database.execute("DELETE FROM manager_building WHERE manager_id = 201")
    database.execute("DELETE FROM manager WHERE manager_id = 201")
    database.execute("DELETE FROM tenant WHERE tenant_id = 4")
    database.execute("UPDATE building SET created_at = UTC_TIMESTAMP() WHERE building_id = 2")


def developer_client():
    return signed_in_client(role="developer", account_id=1)


@pytest.mark.parametrize("path", [OVERVIEW, "/api/developer/buildings/1"])
def test_only_developers_can_open_the_dashboard(database, activity, path):
    assert app.test_client().get(path).status_code == 401
    assert signed_in_client(role="tenant", account_id=2).get(path).status_code == 403
    assert signed_in_client(role="manager", account_id=201).get(path).status_code == 403
    # A developer session with no matching account is signed out.
    assert signed_in_client(role="developer", account_id=99).get(path).status_code == 401
    response = developer_client().get(path)
    assert response.status_code == 200
    assert response.headers["Cache-Control"] == "no-store"


def test_a_developer_session_is_not_a_resident_or_manager(database, activity):
    client = developer_client()
    assert client.get("/api/machines").status_code == 401
    assert client.get("/api/manager/reports").status_code == 401
    assert client.patch("/api/auth/me", json={"name": "Renamed"}).status_code == 401


def test_developers_log_in_on_the_shared_form(database, activity):
    client = app.test_client()
    wrong = client.post("/api/auth/login", json={"email": "dev@booking.test", "password": "nope-nope"})
    assert wrong.status_code == 401
    response = client.post("/api/auth/login", json={"email": "DEV@booking.test", "password": PASSWORD})
    assert response.status_code == 200
    user = response.json["user"]
    assert user == {"role": "developer", "id": 1, "name": "Dev", "email": "dev@booking.test",
                    "building_id": None, "building_name": None}
    assert client.get("/api/auth/me").json["user"] == user
    assert client.get(OVERVIEW).status_code == 200


def test_developer_emails_are_unique_across_every_account_type(database, activity):
    taken = app.test_client().post("/api/auth/signup", json={
        "role": "tenant", "name": "Copy", "email": "dev@booking.test", "password": "password123", "building_id": 1,
    })
    assert taken.status_code == 409
    with pytest.raises(ValueError):
        create_developer("Someone", "resident@booking.test", PASSWORD)
    with pytest.raises(ValueError):
        create_developer("Someone", "dev@booking.test", PASSWORD)
    new_id = create_developer("Second Dev", "second-dev@booking.test", PASSWORD)
    login = app.test_client().post("/api/auth/login", json={"email": "second-dev@booking.test", "password": PASSWORD})
    assert login.json["user"]["id"] == new_id


def test_overview_totals_match_the_manager_report_split(database, activity):
    body = developer_client().get(OVERVIEW).json
    totals = body["totals"]
    # Card $2.50 + refunded $2.50 (half back) on washer 1, $2.00 with $1.00 points on dryer 3, $3.00 in building 2.
    assert totals["payments"] == "9.00"
    assert totals["refunds"] == "1.25"
    assert totals["revenue"] == "7.75"
    assert totals["gross_booking_value"] == "10.00"
    assert totals["building_share"] == "7.00"
    # 20% commission minus the $1.00 of points Tumble funds.
    assert totals["tumble_commission"] == "0.75"
    assert totals["paid_bookings"] == 3
    assert totals["cancelled_bookings"] == 1
    assert totals["points_redeemed"] == 100
    assert totals["building_count"] == 2
    assert totals["active_buildings"] == 2
    assert totals["resident_count"] == 3
    assert totals["active_residents"] == 3
    assert totals["manager_count"] >= 1
    assert body["previous_totals"]["tumble_commission"] == "0.50"
    assert body["points_outstanding"] == 225
    assert body["commission_rate"] == "0.20"
    assert len(body["daily"]) == 7
    assert sum(float(day["tumble_commission"]) for day in body["daily"]) == pytest.approx(0.75)

    rows = {row["building_id"]: row for row in body["buildings"]}
    assert rows[1]["totals"]["tumble_commission"] == "0.15"
    assert rows[1]["totals"]["building_share"] == "4.60"
    assert rows[1]["active_residents"] == 2
    assert rows[1]["machine_count"] == 4
    assert rows[1]["manager_count"] == 1
    assert rows[1]["created_at"] is not None
    assert rows[2]["totals"]["tumble_commission"] == "0.60"
    assert rows[2]["created_at"] is None
    assert rows[2]["last_paid_at"] is not None


def test_overview_period_and_growth(database, activity):
    client = developer_client()
    body = client.get(OVERVIEW + "?start_date=2020-01-01&end_date=2020-01-31").json
    assert body["period"] == {"start_date": "2020-01-01", "end_date": "2020-01-31"}
    assert body["previous_period"] == {"start_date": "2019-12-01", "end_date": "2019-12-31"}
    assert body["totals"]["tumble_commission"] == "0.00"
    assert body["totals"]["active_buildings"] == 0
    assert client.get(OVERVIEW + "?start_date=2020-02-01&end_date=2020-01-01").status_code == 400

    growth = client.get(OVERVIEW).json["growth"]
    assert len(growth["months"]) == 12
    assert growth["untracked"]["buildings"] == 1
    database.execute("SELECT DATE_FORMAT(UTC_TIMESTAMP() - INTERVAL 2 HOUR, '%Y-%m') AS month")
    this_month = database.fetchone()["month"]
    recent = next(row for row in growth["months"] if row["month"] == this_month)
    assert recent["active_buildings"] >= 1
    assert sum(row["active_buildings"] for row in growth["months"][-2:]) >= 2
    assert sum(row["new_buildings"] for row in growth["months"]) == 1


def test_building_page_lists_machines_managers_and_its_own_totals(database, activity):
    client = developer_client()
    body = client.get("/api/developer/buildings/1").json
    assert body["building"]["name"] == "Booking Test Building"
    assert body["building"]["resident_count"] == 2
    assert body["building"]["active_residents"] == 2
    assert body["building"]["points_outstanding"] == 225
    assert [manager["email"] for manager in body["managers"]] == ["dash-manager@booking.test"]
    machines = {row["machine_id"]: row for row in body["machines"]}
    assert sorted(machines) == [1, 2, 3, 4]
    assert machines[1]["paid_bookings"] == 1
    assert machines[1]["cancelled_bookings"] == 1
    assert machines[1]["tumble_commission"] == "0.75"
    assert machines[3]["tumble_commission"] == "-0.60"
    assert machines[4]["paid_bookings"] == 0
    assert machines[1]["cost"] == "2.50"
    assert body["totals"]["tumble_commission"] == "0.15"
    assert body["previous_totals"]["tumble_commission"] == "0.50"
    assert client.get("/api/developer/buildings/999").status_code == 404

    other = client.get("/api/developer/buildings/2").json
    assert other["building"]["points_outstanding"] == 0
    assert other["totals"]["tumble_commission"] == "0.60"


def test_points_outstanding_is_an_all_time_balance(database, activity):
    body = developer_client().get(OVERVIEW + "?start_date=2020-01-01&end_date=2020-01-07").json
    assert body["points_outstanding"] == 225
    assert body["previous_period"] == {"start_date": "2019-12-25", "end_date": "2019-12-31"}
