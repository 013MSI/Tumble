from unittest.mock import MagicMock, patch

from backend.app import app


def test_list_buildings_returns_rows_ordered_by_name():
    rows = [
        {"building_id": 1, "name": "Harlem Heights", "address": "160 Convent Ave, New York, NY"},
        {"building_id": 2, "name": "Riverside Lofts", "address": "500 Riverside Dr, New York, NY"},
    ]
    connection = MagicMock()
    cursor = connection.cursor.return_value.__enter__.return_value
    cursor.fetchall.return_value = rows

    with patch("backend.routes.get_db", return_value=connection):
        response = app.test_client().get("/api/buildings")

    assert response.status_code == 200
    assert response.get_json() == {"buildings": rows}
    query = cursor.execute.call_args.args[0]
    assert "FROM building" in query
    assert "ORDER BY name" in query
