import os
import secrets
from pathlib import Path

from dotenv import load_dotenv
from flask import Flask
from flask_cors import CORS
from mysql.connector import Error as MySQLError

# Load MYSQL_* settings from the repo-root .env. Variables already set in the
# environment win, so tests and Docker can still override them.
load_dotenv(Path(__file__).resolve().parent.parent / ".env")

if __package__:
    from .assistant import assistant
    from .auth import auth
    from .bookings import bookings, checkout, resident
    from .current_bookings import current_bookings
    from .db import close_db
    from .developer import developer
    from .notifications import notifications
    from .reports import reports
    from .rewards import rewards
    from .routes import buildings, health, machines
    from .saved_cards import saved_cards
    from .waitlist import waitlist
else:
    from assistant import assistant
    from auth import auth
    from bookings import bookings, checkout, resident
    from current_bookings import current_bookings
    from db import close_db
    from developer import developer
    from notifications import notifications
    from reports import reports
    from rewards import rewards
    from routes import buildings, health, machines
    from saved_cards import saved_cards
    from waitlist import waitlist

app = Flask(__name__)

# Sessions are stored in a signed cookie, so this key must stay secret. Without one
# in .env, a random key is used and everyone is logged out when the server restarts.
secret_key = os.environ.get("FLASK_SECRET_KEY")
if not secret_key:
    secret_key = secrets.token_hex(32)
    app.logger.warning("FLASK_SECRET_KEY is not set; using a temporary key.")
app.config.update(
    SECRET_KEY=secret_key,
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=os.environ.get("TUMBLE_SECURE_COOKIES") == "1",
    TUMBLE_BOOKING_DEMO=os.environ.get("TUMBLE_BOOKING_DEMO") == "1",
    TUMBLE_UNLIMITED_BOOKINGS=os.environ.get("TUMBLE_UNLIMITED_BOOKINGS") == "1",
)

# In development the Vite proxy serves /api from the frontend's own origin, so
# CORS only matters if the frontend calls the backend URL directly.
CORS(app, origins=["http://localhost:5173"], supports_credentials=True)
app.register_blueprint(health)
app.register_blueprint(machines)
app.register_blueprint(buildings)
app.register_blueprint(auth)
app.register_blueprint(bookings)
app.register_blueprint(checkout)
app.register_blueprint(resident)
app.register_blueprint(current_bookings)
app.register_blueprint(reports)
app.register_blueprint(developer)
app.register_blueprint(rewards)
app.register_blueprint(saved_cards)
app.register_blueprint(assistant)
app.register_blueprint(notifications)
app.register_blueprint(waitlist)
app.teardown_appcontext(close_db)


@app.errorhandler(MySQLError)
def database_unavailable(error):
    # Log the real cause for developers; send the browser a short JSON message.
    app.logger.error("Database error: %s", error)
    return {"error": "The server could not reach the database. Check the MySQL settings in .env."}, 503


if __name__ == "__main__":
    app.run(debug=True)
