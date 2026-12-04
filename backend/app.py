from flask import Flask
from flask_cors import CORS

if __package__:
    from .db import close_db
    from .routes import buildings, health, machines
else:
    from db import close_db
    from routes import buildings, health, machines

app = Flask(__name__)
CORS(app, origins=["http://localhost:5173"])
app.register_blueprint(health)
app.register_blueprint(machines)
app.register_blueprint(buildings)
app.teardown_appcontext(close_db)

if __name__ == "__main__":
    app.run(debug=True)
