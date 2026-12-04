from pathlib import Path

from dotenv import load_dotenv
from flask import Flask
from flask_cors import CORS
from mysql.connector import Error as MySQLError

# Load MYSQL_* settings from the repo-root .env. Variables already set in the
# environment win, so tests and Docker can still override them.
load_dotenv(Path(__file__).resolve().parent.parent / ".env")

if __package__:
    from .auth import auth
    from .db import close_db
    from .routes import buildings, health, machines
else:
    from auth import auth
    from db import close_db
    from routes import buildings, health, machines

app = Flask(__name__)
CORS(app, origins=["http://localhost:5173"])
app.register_blueprint(health)
app.register_blueprint(machines)
app.register_blueprint(buildings)
app.register_blueprint(auth)
app.teardown_appcontext(close_db)


@app.errorhandler(MySQLError)
def database_unavailable(error):
    # Log the real cause for developers; send the browser a short JSON message.
    app.logger.error("Database error: %s", error)
    return {"error": "The server could not reach the database. Check the MySQL settings in .env."}, 503


if __name__ == "__main__":
    app.run(debug=True)
