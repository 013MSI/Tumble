from flask import Flask

if __package__:
    from .routes import health
else:
    from routes import health

app = Flask(__name__)
app.register_blueprint(health)

if __name__ == "__main__":
    app.run(debug=True)
