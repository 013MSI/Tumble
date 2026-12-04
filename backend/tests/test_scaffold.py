from unittest.mock import patch

from backend.app import app
from backend.db import get_db


def test_health_route_does_not_connect_to_mysql():
    with patch("backend.db.mysql.connector.connect") as connect:
        response = app.test_client().get("/")

    assert response.status_code == 200
    assert response.get_json() == {"message": "Backend is running "}
    connect.assert_not_called()


def test_cors_allows_only_the_configured_frontend():
    client = app.test_client()
    frontend_origin = "http://localhost:5173"

    allowed = client.get("/", headers={"Origin": frontend_origin})
    unlisted = client.get("/", headers={"Origin": "http://localhost:3000"})

    assert allowed.headers["Access-Control-Allow-Origin"] == frontend_origin
    assert "Access-Control-Allow-Origin" not in unlisted.headers


def test_database_errors_return_json_503(monkeypatch):
    from mysql.connector import ProgrammingError

    monkeypatch.setenv("MYSQL_USER", "test_user")
    monkeypatch.setenv("MYSQL_DATABASE", "tumble_test")

    with patch("backend.db.mysql.connector.connect", side_effect=ProgrammingError("Access denied")):
        response = app.test_client().get("/api/buildings")

    assert response.status_code == 503
    assert "database" in response.get_json()["error"]


def test_mysql_connection_is_reused_and_closed(monkeypatch):
    monkeypatch.setenv("MYSQL_HOST", "127.0.0.1")
    monkeypatch.setenv("MYSQL_PORT", "3306")
    monkeypatch.setenv("MYSQL_USER", "test_user")
    monkeypatch.setenv("MYSQL_PASSWORD", "test_password")
    monkeypatch.setenv("MYSQL_DATABASE", "tumble_test")

    with patch("backend.db.mysql.connector.connect") as connect:
        with app.app_context():
            connection = get_db()
            assert get_db() is connection
            connect.assert_called_once_with(
                host="127.0.0.1",
                port=3306,
                user="test_user",
                password="test_password",
                database="tumble_test",
            )
            connection.close.assert_not_called()

        connection.close.assert_called_once_with()
