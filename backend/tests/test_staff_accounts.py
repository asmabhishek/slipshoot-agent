"""Built-in staff accounts (PROD-07): passwords, sign-in, sessions, envelopes and the roster."""

from __future__ import annotations

import base64
import json
from collections.abc import Iterator
from datetime import timedelta
from pathlib import Path

import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

from conftest import MORNING
from salesagent import staff_accounts
from salesagent.conversation_flow import HandoverConfig, ownership
from salesagent.main import MODULES
from salesagent.persistence import Database, DbConnection
from salesagent.staff_accounts import passwords, sessions
from salesagent.staff_accounts.challenge import CHALLENGE_TTL, LoginKey, issue, open_envelope

GOOD = "correct horse battery"
POLICY = sessions.SessionPolicy()


@pytest.fixture
def db(tmp_path: Path) -> Iterator[Database]:
    database = Database(f"sqlite:///{tmp_path / 'accounts.db'}")
    database.migrate(MODULES)
    yield database
    database.close()


def make(conn: DbConnection, username: str, role: str, name: str, password: str = GOOD) -> int:
    account, _ = staff_accounts.create(
        conn, username=username, role=role, full_name=name, display_name=name,
        actor="test", now=MORNING, password=password,
    )  # fmt: skip
    return account.id


def audit_details(conn: DbConnection) -> str:
    rows = conn.execute("SELECT actor, action, subject, detail FROM audit_event").fetchall()
    return json.dumps([dict(row) for row in rows])


def seal(key: LoginKey, payload: dict[str, str]) -> str:
    public = serialization.load_der_public_key(base64.b64decode(key.public_spki))
    assert isinstance(public, rsa.RSAPublicKey)
    oaep = padding.OAEP(
        mgf=padding.MGF1(algorithm=hashes.SHA256()), algorithm=hashes.SHA256(), label=None
    )
    return base64.b64encode(public.encrypt(json.dumps(payload).encode(), oaep)).decode()


def test_passwords_are_salted_scrypt_hashes_and_follow_the_policy() -> None:
    stored = passwords.hash_password(GOOD)
    assert stored.startswith("scrypt$") and GOOD not in stored
    assert stored != passwords.hash_password(GOOD)
    assert passwords.verify_password(GOOD, stored)
    assert not passwords.verify_password(GOOD + "!", stored)
    assert not passwords.verify_password(GOOD, "not-a-hash")
    for bad in ("short pass", "x" * 129, "riya-is-the-best", "password1234", "aaaaaaaaaaaaaa"):
        with pytest.raises(passwords.PasswordPolicyError):
            passwords.check_policy(bad, "riya")
    with pytest.raises(passwords.PasswordPolicyError):
        passwords.check_policy(GOOD, "riya", current_hash=stored)
    passwords.check_policy("a different long phrase", "riya", current_hash=stored)
    temporary = passwords.temporary_password()
    passwords.check_policy(temporary, "riya")


def test_admin_created_account_gets_a_one_time_temporary_password(db: Database) -> None:
    with db.transaction() as conn:
        account, temporary = staff_accounts.create(
            conn, username=" Riya.S ", role="sales", full_name="Riya Sharma",
            display_name="Riya", actor="Abhishek", now=MORNING, email="Riya@Example.com",
        )  # fmt: skip
        assert temporary and account.must_change_password
        assert account.username == "riya.s" and account.email == "riya@example.com"
        assert account.scope == "Riya" and "password_hash" not in account.profile()
        for username, display, message in (
            ("riya.s", "Riya2", "username is already used"),
            ("riya2", "riya", "display name is already used"),
            ("riya3", "System", "reserved"),
            ("r!", "Riya3", "Username must be"),
        ):
            with pytest.raises(staff_accounts.AccountError, match=message):
                staff_accounts.create(
                    conn, username=username, role="sales", full_name="X", display_name=display,
                    actor="Abhishek", now=MORNING,
                )  # fmt: skip
        assert staff_accounts.authenticate(conn, "RIYA.S", temporary, MORNING) is not None
        assert temporary not in audit_details(conn)


def test_five_wrong_passwords_lock_the_account_for_fifteen_minutes(db: Database) -> None:
    with db.transaction() as conn:
        make(conn, "karan", "sales", "Karan")
        for _ in range(staff_accounts.accounts.MAX_FAILURES):
            assert staff_accounts.authenticate(conn, "karan", "wrong password!", MORNING) is None
        assert staff_accounts.authenticate(conn, "karan", GOOD, MORNING) is None
        later = MORNING + staff_accounts.accounts.LOCK_FOR + timedelta(seconds=1)
        assert staff_accounts.authenticate(conn, "karan", GOOD, later) is not None
        assert staff_accounts.authenticate(conn, "nobody", GOOD, later) is None
        log = audit_details(conn)
    assert "staff.login.locked" in log and "staff.login" in log
    assert GOOD not in log and "wrong password" not in log and "nobody" not in log


def test_disabling_an_account_blocks_sign_in_and_ends_its_sessions(db: Database) -> None:
    with db.transaction() as conn:
        make(conn, "abhishek", "admin", "Abhishek")
        karan = make(conn, "karan", "sales", "Karan")
        token = sessions.start(conn, karan, MORNING, POLICY)
        staff_accounts.update(conn, karan, {"active": False}, actor="Abhishek", now=MORNING)
        assert sessions.resolve(conn, token, MORNING, POLICY) is None
        assert staff_accounts.authenticate(conn, "karan", GOOD, MORNING) is None


def test_the_last_active_admin_cannot_be_disabled_or_demoted(db: Database) -> None:
    with db.transaction() as conn:
        admin = make(conn, "abhishek", "admin", "Abhishek")
        for change in ({"active": False}, {"role": "manager"}):
            with pytest.raises(staff_accounts.AccountError, match="at least one active admin"):
                staff_accounts.update(conn, admin, change, actor="Abhishek", now=MORNING)
        with pytest.raises(staff_accounts.AccountError, match="cannot be changed"):
            staff_accounts.update(conn, admin, {"display_name": "Abhi"}, actor="x", now=MORNING)
        with pytest.raises(staff_accounts.VersionConflict):
            staff_accounts.update(
                conn, admin, {"phone": "+91 98765 43210"}, actor="x", now=MORNING,
                expected_version=99,
            )  # fmt: skip


def test_sessions_expire_when_idle_or_too_old_and_can_be_revoked(db: Database) -> None:
    with db.transaction() as conn:
        riya = make(conn, "riya", "sales", "Riya")
        token = sessions.start(conn, riya, MORNING, POLICY)
        assert sessions.resolve(conn, token, MORNING, POLICY) == riya
        assert sessions.resolve(conn, token + "x", MORNING, POLICY) is None
        assert sessions.resolve(conn, token, MORNING + POLICY.idle, POLICY) is None
        # Regular use slides the idle timer, but not past the absolute limit.
        moment = MORNING
        while moment + timedelta(minutes=50) < MORNING + POLICY.absolute:
            moment += timedelta(minutes=50)
            assert sessions.resolve(conn, token, moment, POLICY) == riya
        assert sessions.resolve(conn, token, MORNING + POLICY.absolute, POLICY) is None
        other = sessions.start(conn, riya, MORNING, POLICY)
        assert sessions.end(conn, other, MORNING) == riya
        assert sessions.resolve(conn, other, MORNING, POLICY) is None
        stored = conn.execute("SELECT token_hash FROM staff_session").fetchall()
        assert all(row["token_hash"] not in (token, other) for row in stored)


def test_password_change_and_reset_end_other_sessions(db: Database) -> None:
    with db.transaction() as conn:
        riya = make(conn, "riya", "sales", "Riya")
        mine = sessions.start(conn, riya, MORNING, POLICY)
        elsewhere = sessions.start(conn, riya, MORNING, POLICY)
        with pytest.raises(staff_accounts.AccountError, match="current password"):
            staff_accounts.change_password(conn, riya, "wrong!", "new long passphrase", now=MORNING)
        with pytest.raises(staff_accounts.PasswordPolicyError):
            staff_accounts.change_password(conn, riya, GOOD, GOOD, now=MORNING)
        changed = staff_accounts.change_password(
            conn, riya, GOOD, "new long passphrase", now=MORNING, keep_token=mine
        )
        assert not changed.must_change_password
        assert sessions.resolve(conn, mine, MORNING, POLICY) == riya
        assert sessions.resolve(conn, elsewhere, MORNING, POLICY) is None

        temporary = staff_accounts.reset_password(conn, riya, actor="Satinder", now=MORNING)
        assert sessions.resolve(conn, mine, MORNING, POLICY) is None
        account = staff_accounts.authenticate(conn, "riya", temporary, MORNING)
        assert account is not None and account.must_change_password
    assert staff_accounts.can_reset("manager", "sales")
    assert not staff_accounts.can_reset("manager", "manager")
    assert not staff_accounts.can_reset("sales", "sales")


def test_credential_envelope_is_single_use_and_bound_to_its_nonce(db: Database) -> None:
    key = LoginKey.generate()
    fields = ("username", "password")
    with db.transaction() as conn:
        first = issue(conn, key, MORNING)
        body = seal(key, {"username": "riya", "password": GOOD, "nonce": first.nonce})
        opened = open_envelope(conn, key, first.nonce, body, MORNING, fields)
        assert opened == {"username": "riya", "password": GOOD}
        assert open_envelope(conn, key, first.nonce, body, MORNING, fields) is None  # replay

        second = issue(conn, key, MORNING)
        wrong_nonce = seal(key, {"username": "riya", "password": GOOD, "nonce": first.nonce})
        assert open_envelope(conn, key, second.nonce, wrong_nonce, MORNING, fields) is None

        third = issue(conn, key, MORNING)
        tampered = seal(key, {"username": "riya", "password": GOOD, "nonce": third.nonce})
        tampered = ("A" if tampered[0] != "A" else "B") + tampered[1:]
        assert open_envelope(conn, key, third.nonce, tampered, MORNING, fields) is None

        late = issue(conn, key, MORNING)
        body = seal(key, {"username": "riya", "password": GOOD, "nonce": late.nonce})
        assert open_envelope(conn, key, late.nonce, body, MORNING + CHALLENGE_TTL, fields) is None

        missing = issue(conn, key, MORNING)
        body = seal(key, {"username": "riya", "nonce": missing.nonce})
        assert open_envelope(conn, key, missing.nonce, body, MORNING, fields) is None


def test_login_key_loads_from_pem() -> None:
    private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pem = private.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ).decode()
    key = LoginKey.from_pem(pem)
    assert key.decrypt(seal(key, {"a": "b"})) == b'{"a": "b"}'


def test_routing_uses_active_accounts_and_never_a_disabled_salesperson(db: Database) -> None:
    config = HandoverConfig(sales_staff=("Legacy",), managers=("Boss",))
    with db.transaction() as conn:
        assert ownership.roster(conn, config).sales == ("Legacy",)  # no accounts yet
        make(conn, "abhishek", "admin", "Abhishek")
        riya = make(conn, "riya", "sales", "Riya")
        make(conn, "satinder", "manager", "Satinder")
        team = ownership.roster(conn, config)
        assert team.sales == ("Riya",) and team.managers == ("Satinder",)
        assert ownership.route_handover(conn, 1, config, MORNING) == ("Riya", "sales")
        staff_accounts.update(conn, riya, {"active": False}, actor="Abhishek", now=MORNING)
        assert ownership.route_handover(conn, 1, config, MORNING) == ("Satinder", "manager")


def test_bootstrap_admin_is_created_only_while_no_account_exists(db: Database) -> None:
    with db.transaction() as conn:
        admin = staff_accounts.bootstrap_admin(conn, "admin", GOOD, MORNING)
        assert admin is not None and admin.role == "admin" and admin.must_change_password
        assert admin.display_name == "Administrator"
        assert staff_accounts.bootstrap_admin(conn, "second", GOOD, MORNING) is None
