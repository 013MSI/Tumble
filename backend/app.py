from flask import Flask
from flask_cors import CORS

if __package__:
    from .routes import health
else:
    from routes import health

app = Flask(__name__)
CORS(app, origins=["http://localhost:5173"])
app.register_blueprint(health)

if __name__ == "__main__":
    app.run(debug=True)
