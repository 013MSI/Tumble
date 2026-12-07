import os

import mysql.connector
from flask import g


def connect_db():
    """Open a MySQL connection using the app's database settings."""
    user = os.environ.get("MYSQL_USER")
    database = os.environ.get("MYSQL_DATABASE")
    if not user or not database:
        raise RuntimeError("Set MYSQL_USER and MYSQL_DATABASE before connecting to MySQL.")

    try:
        port = int(os.environ.get("MYSQL_PORT", "3306"))
    except ValueError as error:
        raise RuntimeError("MYSQL_PORT must be an integer from 1 to 65535.") from error
    if not 1 <= port <= 65535:
        raise RuntimeError("MYSQL_PORT must be an integer from 1 to 65535.")

    return mysql.connector.connect(
        host=os.environ.get("MYSQL_HOST", "127.0.0.1"),
        port=port,
        user=user,
        password=os.environ.get("MYSQL_PASSWORD", ""),
        database=database,
    )


def get_db():
    """Open and reuse a MySQL connection within the current Flask context."""
    if "mysql_db" not in g:
        g.mysql_db = connect_db()
    return g.mysql_db


def close_db(_error):
    """Close the MySQL connection if this context opened one."""
    connection = g.pop("mysql_db", None)
    if connection is not None:
        connection.close()
