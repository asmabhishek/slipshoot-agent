"use client";

import { createContext, Fragment, useCallback, useContext, useEffect, useState } from "react";
import { api, ApiError, setSignedOutHandler, signOut as endSession, type Me, type Role, type StaffUser } from "./api";
import { PasswordForm, SignInForm } from "./auth-forms";

export const ROLE_LABEL: Record<Role, string> = { admin: "Admin", manager: "Manager", sales: "Salesperson" };

type UserState = {
  /** The signed-in person; `name` is their staff handle used for assignments. */
  user: Me;
  /** Active staff, for assignment pickers. */
  users: StaffUser[];
  /** Re-reads the signed-in person, e.g. after they edit their profile. */
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
};
const UserContext = createContext<UserState | null>(null);

export function useUser(): UserState {
  const state = useContext(UserContext);
  if (!state) throw new Error("useUser needs UserProvider");
  return state;
}

type Status = { kind: "loading" } | { kind: "signed-out"; note?: string } | { kind: "error"; message: string } | { kind: "in"; me: Me };

/** Requires a signed-in staff account for every page (PROD-07). */
export function UserProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<Status>({ kind: "loading" });
  const [users, setUsers] = useState<StaffUser[]>([]);

  const load = useCallback(async () => {
    try {
      setStatus({ kind: "in", me: await api<Me>("me", { quiet401: true }) });
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 401) setStatus({ kind: "signed-out" });
      else setStatus({ kind: "error", message: (reason as Error).message });
    }
  }, []);

  useEffect(() => {
    setSignedOutHandler(() => setStatus({ kind: "signed-out", note: "Your session ended. Please sign in again." }));
    return () => setSignedOutHandler(null);
  }, []);

  useEffect(() => {
    if (status.kind === "loading") void load();
    if (status.kind !== "error") return;
    const timer = setTimeout(() => void load(), 3000); // the backend may still be starting
    return () => clearTimeout(timer);
  }, [status.kind, load]);

  const ready = status.kind === "in" && !status.me.must_change_password;
  const accountId = status.kind === "in" ? status.me.account_id : null;
  useEffect(() => {
    if (!ready) return;
    api<StaffUser[]>("users").then(setUsers).catch(() => setUsers([]));
  }, [ready, accountId]);

  const signOut = useCallback(async () => {
    await endSession().catch(() => undefined);
    setUsers([]);
    setStatus({ kind: "signed-out" });
  }, []);

  if (status.kind === "loading") {
    return <main className="boot"><p role="status" className="muted">Loading...</p></main>;
  }
  if (status.kind === "error") {
    return (
      <main className="boot">
        <p role="status" className="notice error">
          Cannot reach the backend ({status.message}). Start scripts\run.ps1; this page keeps trying.
        </p>
      </main>
    );
  }
  if (status.kind === "signed-out") {
    return (
      <>
        {status.note && <p className="notice warn auth-note" role="status">{status.note}</p>}
        <SignInForm onSignedIn={(me) => setStatus({ kind: "in", me })} />
      </>
    );
  }
  const me = status.me;
  if (me.must_change_password) {
    return (
      <main className="auth-page">
        <section className="card auth-card" aria-labelledby="first-password">
          <h1 id="first-password">Welcome, {me.full_name || me.name}</h1>
          <PasswordForm forced onChanged={(next) => setStatus({ kind: "in", me: next })} />
          <button className="link" onClick={() => void signOut()}>Sign out</button>
        </section>
      </main>
    );
  }
  return (
    <UserContext value={{ user: me, users, refresh: load, signOut }}>
      {/* A new key drops everything the previous person had loaded. */}
      <Fragment key={me.account_id}>{children}</Fragment>
    </UserContext>
  );
}
