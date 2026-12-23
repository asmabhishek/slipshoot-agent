"use client";

import { createContext, Fragment, useCallback, useContext, useEffect, useState } from "react";
import { api, setApiUser, type LocalUser, type Role } from "./api";

const STORAGE_KEY = "salesagent.user";
export const ROLE_LABEL: Record<Role, string> = { admin: "Admin", manager: "Manager", sales: "Salesperson" };

type UserState = { user: LocalUser; users: LocalUser[]; switchTo: (id: string) => void };
const UserContext = createContext<UserState | null>(null);

export function useUser(): UserState {
  const state = useContext(UserContext);
  if (!state) throw new Error("useUser needs UserProvider");
  return state;
}

function remembered(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Chooses who the portal acts as. This is impersonation for local use, not sign-in. */
export function UserProvider({ children }: { children: React.ReactNode }) {
  const [users, setUsers] = useState<LocalUser[]>([]);
  const [user, setUser] = useState<LocalUser | null>(null);
  const [error, setError] = useState<string | null>(null);

  const choose = useCallback((next: LocalUser) => {
    setApiUser(next.id); // before the pages below render and start loading
    try {
      localStorage.setItem(STORAGE_KEY, next.id);
    } catch {
      // Private browsing: the choice lasts until the page is closed.
    }
    setUser(next);
  }, []);

  const load = useCallback(async () => {
    try {
      const list = await api<LocalUser[]>("users");
      const first = list.find((u) => u.id === remembered()) ?? list[0];
      setUsers(list);
      setError(null);
      if (first) choose(first);
    } catch (reason) {
      setError((reason as Error).message);
    }
  }, [choose]);

  useEffect(() => {
    if (user) return;
    void load();
    const timer = setInterval(() => void load(), 3000); // the backend may still be starting
    return () => clearInterval(timer);
  }, [user, load]);

  if (!user) {
    return (
      <main className="boot">
        <p role="status" className={error ? "notice error" : "muted"}>
          {error ? `Cannot reach the backend (${error}). Start scripts\\run.ps1; this page keeps trying.` : "Loading..."}
        </p>
      </main>
    );
  }
  const switchTo = (id: string) => {
    const next = users.find((u) => u.id === id);
    if (next) choose(next);
  };
  return (
    <UserContext value={{ user, users, switchTo }}>
      {/* A new key drops everything the previous user had loaded. */}
      <Fragment key={user.id}>{children}</Fragment>
    </UserContext>
  );
}
