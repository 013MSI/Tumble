
from flask import Blueprint, request

if __package__:
    from .db import get_db
    from .auth import current_account
else:
    from db import get_db
    from auth import current_account

health = Blueprint("health", __name__)
machines = Blueprint("machines", __name__, url_prefix="/api")
buildings = Blueprint("buildings", __name__, url_prefix="/api")


@health.route("/")
def home():
    return {"message": "Backend is running "}


@buildings.get("/buildings")
def list_buildings():
    """List buildings so residents can pick theirs when signing up."""
    with get_db().cursor(dictionary=True) as cursor:
        cursor.execute("SELECT building_id, name, address FROM building ORDER BY name")
        rows = cursor.fetchall()

    return {"buildings": rows}


@machines.get("/machines")
def list_machines():
    account = current_account()

    if not account:
        return {"error": "Login required"}, 401

    conditions = []
    params = []

    building_id = account["building_id"]

    if "building_id" in request.args:
        building_id = request.args.get("building_id", type=int)
        if building_id is None or not 1 <= building_id <= 2_147_483_647:
            return {"error": "building_id must be a positive MySQL INT"}, 400

    if account["role"] == "manager":
        with get_db().cursor(dictionary=True) as cursor:
            cursor.execute(
                "SELECT building_id FROM manager_building WHERE manager_id = %s AND building_id = %s",
                (account["id"], building_id),
            )
            if not cursor.fetchone():
                return {"error": "Building access denied"}, 403
    elif building_id != account["building_id"]:
        return {"error": "Building access denied"}, 403

    conditions.append("building_id = %s")
    params.append(building_id)

    machine_type = request.args.get("type")
    if machine_type is not None:
        if machine_type not in ("washer", "dryer"):
            return {"error": "type must be washer or dryer"}, 400
        conditions.append("type = %s")
        params.append(machine_type)

    status = request.args.get("status")
    if status is not None:
        if status not in ("available", "in_use", "out_of_order"):
            return {"error": "status must be available, in_use, or out_of_order"}, 400
        conditions.append("status = %s")
        params.append(status)

    query = "SELECT machine_id, building_id, type, cost, duration_min, status FROM machine"
    query += " WHERE " + " AND ".join(conditions)
    query += " ORDER BY machine_id"

    with get_db().cursor(dictionary=True) as cursor:
        cursor.execute(query, tuple(params))
        rows = cursor.fetchall()

    return {"machines": rows}


@buildings.route("/manager/buildings", methods=["GET", "POST"])
def manager_buildings():
    account = current_account()

    if not account:
        return {"error": "Login required"}, 401

    if account["role"] != "manager":
        return {"error": "Manager access required"}, 403

    manager_id = account["id"]
    connection = get_db()

    with connection.cursor(dictionary=True) as cursor:
        if request.method == "POST":
            data = request.get_json(silent=True)

            if not isinstance(data, dict):
                return {"error": "Invalid building details"}, 400

            name = data.get("name", "")
            address = data.get("address", "")

            if not isinstance(name, str) or not isinstance(address, str):
                return {"error": "Invalid building details"}, 400

            name = name.strip()
            address = address.strip()

            if not name or not address or len(name) > 100 or len(address) > 255:
                return {"error": "Invalid building name or address"}, 400

            cursor.execute(
                "INSERT INTO building (name, address) VALUES (%s, %s)",
                (name, address),
            )
            building_id = cursor.lastrowid

            cursor.execute(
                "INSERT INTO manager_building (manager_id, building_id) VALUES (%s, %s)",
                (manager_id, building_id),
            )

            connection.commit()

            return {
                "building_id": building_id,
                "name": name,
                "address": address,
            }, 201

        cursor.execute(
            """
            SELECT b.building_id, b.name, b.address
            FROM building b
            JOIN manager_building mb ON b.building_id = mb.building_id
            WHERE mb.manager_id = %s
            ORDER BY b.name
            """,
            (manager_id,),
        )

        return {"buildings": cursor.fetchall()}


@buildings.route("/manager/buildings/<int:building_id>", methods=["PATCH", "DELETE"])
def manage_building(building_id):
    account = current_account()

    if not account:
        return {"error": "Login required"}, 401

    if account["role"] != "manager":
        return {"error": "Manager access required"}, 403

    manager_id = account["id"]
    connection = get_db()

    with connection.cursor(dictionary=True) as cursor:
        cursor.execute(
            "SELECT manager_id FROM manager WHERE manager_id = %s FOR UPDATE",
            (manager_id,),
        )
        cursor.fetchone()

        cursor.execute(
            "SELECT building_id FROM manager_building WHERE manager_id = %s FOR UPDATE",
            (manager_id,),
        )
        assigned = [row["building_id"] for row in cursor.fetchall()]

        if building_id not in assigned:
            return {"error": "Building access denied"}, 403

        if request.method == "PATCH":
            cursor.execute(
                "UPDATE manager SET building_id = %s WHERE manager_id = %s",
                (building_id, manager_id),
            )
        else:
            if len(assigned) == 1:
                return {"error": "Keep at least one building"}, 400

            remaining = [bid for bid in assigned if bid != building_id]

            cursor.execute(
                """
                UPDATE manager SET building_id = %s
                WHERE manager_id = %s AND building_id = %s
                """,
                (remaining[0], manager_id, building_id),
            )

            cursor.execute(
                "DELETE FROM manager_building WHERE manager_id = %s AND building_id = %s",
                (manager_id, building_id),
            )

        connection.commit()

    return {"message": "Building updated successfully"}
