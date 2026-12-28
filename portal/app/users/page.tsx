"use client";

import { useCallback, useEffect, useState } from "react";
import { api, type Account, type Role } from "../../lib/api";
import { ROLE_LABEL, useUser } from "../../lib/user";

type NewAccount = {
  username: string; display_name: string; full_name: string; role: Role;
  email: string; phone: string; designation: string;
};
const BLANK: NewAccount = { username: "", display_name: "", full_name: "", role: "sales", email: "", phone: "", designation: "" };
const ROLES: Role[] = ["sales", "manager", "admin"];

/** A temporary password is shown exactly once, to the person who created or reset it. */
function OneTimePassword({ who, password, onDone }: { who: string; password: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="notice warn" role="alert">
      <p style={{ margin: 0 }}>
        Temporary password for <b>{who}</b>. Share it privately; it is shown only now and must be changed at first sign-in.
      </p>
      <p className="row" style={{ margin: ".5rem 0 0" }}>
        <code className="secret">{password}</code>
        <button className="secondary" onClick={() => void navigator.clipboard?.writeText(password).then(() => setCopied(true))}>
          {copied ? "Copied" : "Copy"}
        </button>
        <button onClick={onDone}>Done</button>
      </p>
    </div>
  );
}

function AccountRow({ account, isAdmin, isSelf, canReset, onSaved, onReset }: {
  account: Account; isAdmin: boolean; isSelf: boolean; canReset: boolean;
  onSaved: (a: Account) => void; onReset: (a: Account) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [role, setRole] = useState<Role>(account.role);
  const [designation, setDesignation] = useState(account.designation);
  const [error, setError] = useState<string | null>(null);

  async function update(changes: Record<string, unknown>) {
    try {
      onSaved(await api<Account>(`accounts/${account.id}`, { method: "PUT", body: { version: account.version, ...changes } }));
      setEditing(false);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const state = !account.active ? <span className="pill quiet">Disabled</span>
    : account.locked ? <span className="pill bad">Locked</span>
    : account.must_change_password ? <span className="pill warn">Must set password</span>
    : <span className="pill">Active</span>;

  return (
    <tr>
      <td>
        <b>{account.display_name}</b> <span className="muted">({account.username})</span><br />
        <span className="muted">{account.full_name}{account.email ? ` · ${account.email}` : ""}</span>
        {error && <p className="notice error">{error}</p>}
      </td>
      <td>
        {editing ? (
          <div className="row">
            <select value={role} onChange={(e) => setRole(e.target.value as Role)} aria-label="Role">
              {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </select>
            <input value={designation} onChange={(e) => setDesignation(e.target.value)} placeholder="Designation" aria-label="Designation" maxLength={60} />
          </div>
        ) : (
          <>{ROLE_LABEL[account.role]}{account.designation ? <><br /><span className="muted">{account.designation}</span></> : null}</>
        )}
      </td>
      <td>{state}</td>
      <td className="muted">{account.last_login_at ? new Date(account.last_login_at).toLocaleString("en-IN") : "Never"}</td>
      <td>
        <div className="row">
          {isAdmin && (editing ? (
            <>
              <button onClick={() => void update({ role, designation })}>Save</button>
              <button className="secondary" onClick={() => { setEditing(false); setRole(account.role); setDesignation(account.designation); }}>Cancel</button>
            </>
          ) : (
            <>
              <button className="secondary" onClick={() => setEditing(true)}>Edit</button>
              {!isSelf && (
                <button className={account.active ? "danger" : "secondary"} onClick={() => void update({ active: !account.active })}>
                  {account.active ? "Disable" : "Enable"}
                </button>
              )}
            </>
          ))}
          {canReset && account.active && <button className="secondary" onClick={() => onReset(account)}>Reset password</button>}
        </div>
      </td>
    </tr>
  );
}

export default function UsersPage() {
  const { user } = useUser();
  const isAdmin = user.role === "admin";
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [form, setForm] = useState<NewAccount>(BLANK);
  const [error, setError] = useState<string | null>(null);
  const [secret, setSecret] = useState<{ who: string; password: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api<Account[]>("accounts").then(setAccounts).catch((e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const set = (field: keyof NewAccount) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setForm({ ...form, [field]: event.target.value });

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      const created = await api<{ account: Account; temporary_password: string }>("accounts", {
        method: "POST", body: { ...form, username: form.username.trim().toLowerCase() },
      });
      setSecret({ who: created.account.username, password: created.temporary_password });
      setForm(BLANK);
      setError(null);
      load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function reset(account: Account) {
    if (!window.confirm(`Reset the password for ${account.display_name}? They will be signed out everywhere.`)) return;
    try {
      const result = await api<{ temporary_password: string }>(`accounts/${account.id}/reset-password`, { method: "POST" });
      setSecret({ who: account.username, password: result.temporary_password });
      setError(null);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const canReset = (target: Account) =>
    target.id !== user.account_id && (isAdmin || (user.role === "manager" && target.role === "sales"));

  return (
    <main>
      <h1>Users</h1>
      <p className="muted">
        Staff sign in with their own username and password. {isAdmin ? "Admins add people, change roles and disable accounts; " : ""}
        managers can reset passwords for salespeople.
      </p>
      {secret && <OneTimePassword who={secret.who} password={secret.password} onDone={() => setSecret(null)} />}
      {error && <p className="notice error" role="alert">{error}</p>}
      {isAdmin && (
        <section>
          <h2>Add a person</h2>
          <form onSubmit={(e) => void create(e)}>
            <div className="grid three">
              <label className="field">Username<input required autoCapitalize="none" spellCheck={false} pattern={"[a-zA-Z0-9][a-zA-Z0-9._\\-]{2,31}"}
                value={form.username} onChange={set("username")} /><small className="muted">3-32 letters, digits, . _ -</small></label>
              <label className="field">Staff name<input required maxLength={30} value={form.display_name} onChange={set("display_name")} />
                <small className="muted">Short name shown on assignments, e.g. Riya</small></label>
              <label className="field">Full name<input required maxLength={120} value={form.full_name} onChange={set("full_name")} /></label>
              <label className="field">Role
                <select value={form.role} onChange={set("role")}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
              </label>
              <label className="field">Email<input type="email" value={form.email} onChange={set("email")} /></label>
              <label className="field">Phone<input type="tel" value={form.phone} onChange={set("phone")} /></label>
              <label className="field">Designation<input maxLength={60} value={form.designation} onChange={set("designation")} /></label>
            </div>
            <button type="submit" disabled={busy}>{busy ? "Adding..." : "Add and create temporary password"}</button>
          </form>
        </section>
      )}
      <section>
        <h2>People</h2>
        {accounts === null ? <p className="muted">Loading...</p> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Person</th><th>Role</th><th>Status</th><th>Last sign-in</th><th>Actions</th></tr></thead>
              <tbody>
                {accounts.map((a) => (
                  <AccountRow key={`${a.id}-${a.version}`} account={a} isAdmin={isAdmin} isSelf={a.id === user.account_id} canReset={canReset(a)}
                    onSaved={(next) => setAccounts(accounts.map((x) => (x.id === next.id ? next : x)))} onReset={(t) => void reset(t)} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
