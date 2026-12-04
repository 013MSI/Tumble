from flask import Blueprint, request

if __package__:
    from .db import get_db
else:
    from db import get_db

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
    conditions = []
    params = []

    if "building_id" in request.args:
        building_id = request.args.get("building_id", type=int)
        if building_id is None or not 1 <= building_id <= 2_147_483_647:
            return {"error": "building_id must be a positive MySQL INT"}, 400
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
    if conditions:
        query += " WHERE " + " AND ".join(conditions)
    query += " ORDER BY machine_id"

    with get_db().cursor(dictionary=True) as cursor:
        cursor.execute(query, tuple(params))
        rows = cursor.fetchall()

    return {"machines": rows}
