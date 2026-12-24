"""The business profile page's API, and publishing the profile as a Foundry voice agent."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from conftest import ADMIN, LOCAL, FakeAdapter, Harness, make_settings
from salesagent.knowledge import Catalogue, ProfileStore
from salesagent.main import create_app
from salesagent.voice_agent import FoundryError, VoicePublisher, build_definition


class FakeFoundry:
    def __init__(self, existing: dict[str, Any] | None = None, fail: str = "") -> None:
        self.existing = existing
        self.fail = fail
        self.created: list[dict[str, Any]] = []

    def get(self, name: str) -> dict[str, Any] | None:
        return self.existing

    def create_version(self, name: str, body: dict[str, Any]) -> dict[str, Any]:
        if self.fail:
            raise FoundryError(self.fail)
        self.created.append(body)
        version = {"version": str(len(self.created)), "status": "active", **body}
        self.existing = {"versions": {"latest": version}}
        return version


@pytest.fixture
def foundry() -> FakeFoundry:
    return FakeFoundry()


@pytest.fixture
def app(tmp_path: Path, foundry: FakeFoundry) -> Iterator[Harness]:
    adapter = FakeAdapter()
    application = create_app(
        make_settings(tmp_path),
        adapters={"whatsapp": adapter},
        foundry_agents=foundry,  # type: ignore[arg-type]
    )
    with TestClient(application, base_url=LOCAL) as client:
        yield Harness(client, adapter)


def _publisher(app: Harness) -> VoicePublisher:
    publisher: VoicePublisher = app.client.app.state.container.voice_agent  # type: ignore[attr-defined]
    return publisher


def _save(app: Harness, edit: Any, version: int | None = None) -> Any:
    current = app.client.get("/local/profile").json()["profile"]
    edit(current)
    return app.client.put(
        "/local/profile",
        json={"expected_version": version or current["version"], "profile": current},
        headers=ADMIN,
    )


def test_saving_the_profile_changes_the_next_greeting_without_a_restart(app: Harness) -> None:
    def rename(p: dict[str, Any]) -> None:
        p["identity"]["name"] = "Rang Textiles"
        p["identity"]["assistant_name"] = "Asha"

    response = _save(app, rename)
    assert response.status_code == 200, response.text
    saved = response.json()
    assert saved["profile"]["version"] == 2 and saved["profile"]["updated_by"] == "portal"
    assert "I'm Asha, the AI assistant of Rang Textiles" in app.say("Hi")
    audit = app.client.get("/local/audit").json()
    assert any(a["action"] == "profile.save" for a in audit)


def test_a_save_based_on_an_old_version_is_refused(app: Harness) -> None:
    assert _save(app, lambda p: None).status_code == 200
    stale = _save(app, lambda p: p["identity"].update(name="Other"), version=1)
    assert stale.status_code == 409 and "version 2" in stale.json()["detail"]


def test_invalid_edits_list_every_problem_and_change_nothing(app: Harness) -> None:
    def break_it(p: dict[str, Any]) -> None:
        p["identity"]["name"] = ""
        p["greeting"]["text"]["en"] = "Welcome to our shop"

    response = _save(app, break_it)
    assert response.status_code == 422
    errors = response.json()["detail"]["errors"]
    assert any("identity.name" in e for e in errors)
    assert any("AI assistant" in e for e in errors)
    assert app.client.get("/local/profile").json()["profile"]["version"] == 1


def test_an_earlier_version_can_be_restored_as_a_new_version(app: Harness) -> None:
    _save(app, lambda p: p["identity"].update(name="Rang Textiles"))
    history = app.client.get("/local/profile/history").json()
    assert [h["version"] for h in history] == [2, 1]
    restored = app.client.post(
        "/local/profile/restore/1", json={"expected_version": 2}, headers=ADMIN
    ).json()
    assert restored["profile"]["version"] == 3
    assert restored["profile"]["identity"]["name"] == "Griha Sajja Decor"
    missing = app.client.post(
        "/local/profile/restore/99", json={"expected_version": 3}, headers=ADMIN
    )
    assert missing.status_code == 404


def test_policy_text_that_disagrees_with_the_catalogue_is_a_warning(app: Harness) -> None:
    assert app.client.get("/local/profile").json()["warnings"] == [
        "handover: no contact number, so customers asking for a person get none"
    ]

    def free_delivery(p: dict[str, Any]) -> None:
        p["policies"]["delivery"]["en"] = "Delivery is always free."

    warnings = _save(app, free_delivery).json()["warnings"]
    assert any("policies.delivery.en" in w for w in warnings)


def test_saving_warms_up_a_new_voice_agent_version(app: Harness, foundry: FakeFoundry) -> None:
    assert app.client.get("/local/profile/voice").json()["state"] == "idle"
    saved = _save(app, lambda p: p["identity"].update(assistant_name="Asha")).json()
    assert saved["voice_agent"]["state"] in ("warming", "ready")
    _publisher(app).wait()
    status = app.client.get("/local/profile/voice").json()
    assert status["state"] == "ready" and status["agent_version"] == "1"
    assert status["profile_version"] == 2
    body = foundry.created[0]
    assert body["metadata"]["managed_by"] == "salesagent"
    definition = body["definition"]
    assert definition["kind"] == "voice" and definition["model"] == "gpt-realtime-2.1"
    assert definition["greeting"]["text"].startswith("Hello! I'm Asha, the AI assistant")
    # The fixed rules come first, so the profile cannot override them.
    assert definition["instructions"].startswith("# Fixed rules")
    assert "DEC-MIRR-01" in definition["instructions"]


def test_an_agent_this_app_did_not_create_is_never_changed(tmp_path: Path) -> None:
    template = {"versions": {"latest": {"version": "1", "metadata": {"template_id": "x"}}}}
    foundry = FakeFoundry(existing=template)
    settings = make_settings(tmp_path)
    store = ProfileStore(settings.business_profile_path)
    catalogue = Catalogue.load(settings.catalogue_path)
    publisher = VoicePublisher(
        foundry,  # type: ignore[arg-type]
        "marketing-lead-capture",
        lambda p: build_definition(p, catalogue, "gpt-realtime-2.1", "voice"),
    )
    publisher.publish(store.current())
    publisher.wait()
    status = publisher.status()
    assert status["state"] == "failed" and "was not created by this app" in status["error"]
    assert foundry.created == []


def test_a_failed_publish_can_be_retried(app: Harness, foundry: FakeFoundry) -> None:
    foundry.fail = "Foundry returned 403: no permission"
    _save(app, lambda p: None)
    _publisher(app).wait()
    failed = app.client.get("/local/profile/voice").json()
    assert failed["state"] == "failed" and "403" in failed["error"]
    foundry.fail = ""
    app.client.post("/local/profile/voice/publish", headers=ADMIN)
    _publisher(app).wait()
    assert app.client.get("/local/profile/voice").json()["state"] == "ready"


def test_without_a_foundry_project_the_voice_agent_is_not_configured(tmp_path: Path) -> None:
    application = create_app(make_settings(tmp_path), adapters={"whatsapp": FakeAdapter()})
    with TestClient(application, base_url=LOCAL) as client:
        assert client.get("/local/profile/voice").json()["state"] == "not_configured"


def test_db_profile_store_persists_across_restarts_without_mutating_seed(tmp_path: Path) -> None:
    from salesagent.knowledge import SCHEMA as KNOWLEDGE_SCHEMA
    from salesagent.persistence import Database, ModuleSchema

    settings = make_settings(tmp_path)
    seed_before = settings.business_profile_path.read_text(encoding="utf-8")
    db = Database(settings.database_url)
    db.migrate([ModuleSchema("knowledge", KNOWLEDGE_SCHEMA)])

    store_a = ProfileStore(settings.business_profile_path, db)
    store_b = ProfileStore(settings.business_profile_path, db)
    assert store_a.current().version == 1

    raw = store_a.raw()
    raw["identity"]["name"] = "Kala Mandir Home"
    saved = store_a.save(raw, expected_version=1, actor="Abhishek")
    assert saved.version == 2
    # Seed JSON on disk is never modified in DB mode.
    assert settings.business_profile_path.read_text(encoding="utf-8") == seed_before
    # Another replica/store instance sees the new version immediately without restart.
    assert store_b.current().version == 2
    assert store_b.current().name == "Kala Mandir Home"
    # Fresh store after restart loads version 2 from DB instead of re-seeding version 1.
    restarted = ProfileStore(settings.business_profile_path, db)
    assert restarted.current().version == 2
    assert restarted.current().name == "Kala Mandir Home"
    assert [h["version"] for h in restarted.history()] == [2, 1]
