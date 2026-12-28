"use client";

import { useState } from "react";
import { ApiError, changePassword, signIn, type Me } from "./api";

const POLICY = "At least 12 characters. Avoid your username and common passwords; a short phrase works well.";

function message(reason: unknown): string {
  return reason instanceof ApiError || reason instanceof Error ? reason.message : String(reason);
}

/** Username and password, sealed in the browser before they are sent. */
export function SignInForm({ onSignedIn }: { onSignedIn: (me: Me) => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const me = await signIn(username.trim().toLowerCase(), password);
      setPassword("");
      onSignedIn(me);
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page">
      <form className="card auth-card" onSubmit={(e) => void submit(e)} aria-labelledby="sign-in-title">
        <h1 id="sign-in-title">Sign in</h1>
        <p className="muted">Slipshoot Sales portal</p>
        <label>Username
          <input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required
            value={username} onChange={(e) => setUsername(e.target.value)} autoFocus />
        </label>
        <label>Password
          <input name="password" type="password" autoComplete="current-password" required
            value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        {error && <p className="notice error" role="alert">{error}</p>}
        <button type="submit" disabled={busy || !username || !password}>{busy ? "Signing in..." : "Sign in"}</button>
        <p className="muted small">Forgot your password? Ask your manager or an admin to reset it.</p>
      </form>
    </main>
  );
}

/** Change one's own password; `forced` is the first sign-in or after a reset. */
export function PasswordForm({ forced = false, onChanged }: { forced?: boolean; onChanged: (me: Me) => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const mismatch = again.length > 0 && next !== again;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (next !== again) return;
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      const me = await changePassword(current, next);
      setCurrent("");
      setNext("");
      setAgain("");
      setDone(true);
      onChanged(me);
    } catch (reason) {
      setError(message(reason));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-form" onSubmit={(e) => void submit(e)} aria-label="Change password">
      {forced && <p className="notice warn">Choose a new password before you continue.</p>}
      <label>{forced ? "Temporary password" : "Current password"}
        <input type="password" autoComplete="current-password" required value={current}
          onChange={(e) => setCurrent(e.target.value)} />
      </label>
      <label>New password
        <input type="password" autoComplete="new-password" required minLength={12} maxLength={128} value={next}
          onChange={(e) => setNext(e.target.value)} aria-describedby="password-policy" />
      </label>
      <label>Repeat new password
        <input type="password" autoComplete="new-password" required value={again}
          onChange={(e) => setAgain(e.target.value)} aria-invalid={mismatch} />
      </label>
      <p id="password-policy" className="muted small">{POLICY}</p>
      {mismatch && <p className="notice error">The new passwords do not match.</p>}
      {error && <p className="notice error" role="alert">{error}</p>}
      {done && !forced && <p className="notice ok" role="status">Password changed. Your other sessions were signed out.</p>}
      <button type="submit" disabled={busy || !current || next.length < 12 || next !== again}>
        {busy ? "Saving..." : "Change password"}
      </button>
    </form>
  );
}
