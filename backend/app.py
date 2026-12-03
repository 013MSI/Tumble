import os

from flask import Flask
from flask_cors import CORS

if __package__:
    from .bookings import bookings
    from .db import close_db
    from .routes import health, machines
else:
    from bookings import bookings
    from db import close_db
    from routes import health, machines

app = Flask(__name__)
app.config["TUMBLE_BOOKING_DEMO"] = os.environ.get("TUMBLE_BOOKING_DEMO") == "1"
CORS(app, origins=["http://localhost:5173"])
app.register_blueprint(health)
app.register_blueprint(machines)
app.register_blueprint(bookings)
app.teardown_appcontext(close_db)

if __name__ == "__main__":
    app.run(debug=True)
