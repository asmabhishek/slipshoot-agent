from fastapi.testclient import TestClient

from salesagent.config import Settings
from salesagent.main import create_app


def test_health() -> None:
    client = TestClient(create_app(Settings(_env_file=None)))  # type: ignore[call-arg]
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
