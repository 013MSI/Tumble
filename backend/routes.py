from flask import Blueprint

health = Blueprint("health", __name__)


@health.route("/")
def home():
    return {"message": "Backend is running "}
