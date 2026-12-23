"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Role } from "../lib/api";
import { ROLE_LABEL, useUser } from "../lib/user";

const EVERYONE: Role[] = ["admin", "manager", "sales"];
const NAV: { href: string; label: string; roles: Role[]; icon: string }[] = [
  { href: "/", label: "Dashboard", roles: EVERYONE, icon: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z" },
  { href: "/leads", label: "Leads", roles: EVERYONE, icon: "M16 20v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M13 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM21 20v-2a4 4 0 0 0-3-3.8M16 3.7a3.5 3.5 0 0 1 0 6.6" },
  { href: "/operations#conversations", label: "Conversations", roles: ["admin"], icon: "M21 4H3v13h5l4 4 4-4h5zM7 9h10M7 13h6" },
  { href: "/operations#followups", label: "Follow-ups", roles: ["admin"], icon: "M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM12 6v6l4 2" },
  { href: "/leads/review", label: "Identity review", roles: ["admin", "manager"], icon: "M9 11l3 3 8-8M20 12v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h10" },
  { href: "/operations", label: "Operations", roles: ["admin"], icon: "M3 12h4l3-8 4 16 3-8h4" },
  { href: "/profile", label: "Business profile", roles: ["admin"], icon: "M4 9l1-5h14l1 5M4 9v11h16V9M4 9h16M10 20v-6h4v6" },
];

function toggleTheme() {
  const root = document.documentElement;
  const next = root.dataset.theme === "dark" ? "light" : "dark";
  root.dataset.theme = next;
  try {
    localStorage.setItem("salesagent.theme", next);
  } catch {
    // The choice lasts until the page is closed.
  }
}

function Icon({ path }: { path: string }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={path} /></svg>
  );
}

export function Shell({ children }: { children: React.ReactNode }) {
  const { user, users, switchTo } = useUser();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const page = NAV.find((item) => item.href === pathname);
  const allowed = !page || page.roles.includes(user.role);

  useEffect(() => {
    if (!open) return;
    const opener = menuButton.current;
    sidebar.current?.querySelector("a")?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    // The drawer does not exist on wide screens, so it must not leave the page inert there.
    const wide = window.matchMedia("(min-width: 64.01rem)");
    const onWide = () => { if (wide.matches) setOpen(false); };
    document.addEventListener("keydown", onKey);
    wide.addEventListener("change", onWide);
    return () => {
      document.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", onWide);
      opener?.focus();
    };
  }, [open]);

  return (
    <div className="shell">
      <aside ref={sidebar} id="menu" className={`sidebar${open ? " open" : ""}`}>
        <div className="brand"><span className="brand-mark"><Icon path="M22 2 2 9l8 3 3 9 9-19ZM10 12l12-10" /></span>Slipshoot Sales</div>
        <nav aria-label="Main">
          {NAV.filter((item) => item.roles.includes(user.role)).map((item) => (
            <Link key={item.href} href={item.href} aria-current={item.href === pathname ? "page" : undefined}
              onClick={() => setOpen(false)}>
              <Icon path={item.icon} />{item.href === "/" && user.role === "sales" ? "My Day" : item.label}
            </Link>
          ))}
        </nav>
        <p className="sidebar-note">Local preview. Switching user is not real sign-in.</p>
      </aside>
      {open && <div className="scrim" onClick={() => setOpen(false)} />}

      <div className="stage" inert={open}>
        <header className="topbar">
          <button ref={menuButton} className="icon-button menu-button" aria-label="Open menu" aria-expanded={open}
            aria-controls="menu" onClick={() => setOpen(true)}>
            <Icon path="M4 7h16M4 12h16M4 17h10" />
          </button>
          {pathname === "/" && user.role === "sales" && <span className="mobile-page-title">My Day</span>}
          <span className="topbar-space" />
          <label className="viewing">
            <span className="viewing-label">Viewing as</span>
            <span className={`avatar ${user.role}`} aria-hidden="true">{user.name[0]}</span>
            <select value={user.id} onChange={(e) => switchTo(e.target.value)}>
              {users.map((u) => <option key={u.id} value={u.id}>{u.name} · {ROLE_LABEL[u.role]}</option>)}
            </select>
          </label>
          <button className="icon-button" aria-label="Switch between light and dark" onClick={toggleTheme}>
            <span className="theme-moon"><Icon path="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z" /></span>
            <span className="theme-sun"><Icon path="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5m-2 7a5 5 0 1 1-10 0 5 5 0 0 1 10 0Z" /></span>
          </button>
        </header>
        {allowed ? children : (
          <main>
            <h1>{page.label}</h1>
            <p className="notice warn">
              This page is not available to a {ROLE_LABEL[user.role].toLowerCase()}. <Link href="/">Go to My Day</Link>
            </p>
          </main>
        )}
      </div>
    </div>
  );
}
