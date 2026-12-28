"use client";

import { useEffect, useState } from "react";
import { api, type Account, type Presence } from "../../lib/api";
import { PasswordForm } from "../../lib/auth-forms";
import { ROLE_LABEL, useUser } from "../../lib/user";
import { WorkingHours } from "../working-hours";

type Draft = Pick<Account, "full_name" | "email" | "phone" | "timezone" | "language" | "photo">;
const PHOTO_SIZE = 192;

/** Shrinks a chosen picture to a small square JPEG data URL (well under the 200k limit). */
async function squarePhoto(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const side = Math.min(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement("canvas");
    canvas.width = PHOTO_SIZE;
    canvas.height = PHOTO_SIZE;
    canvas.getContext("2d")?.drawImage(
      image, (image.naturalWidth - side) / 2, (image.naturalHeight - side) / 2, side, side, 0, 0, PHOTO_SIZE, PHOTO_SIZE,
    );
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function draftOf(account: Account): Draft {
  const { full_name, email, phone, timezone, language, photo } = account;
  return { full_name, email, phone, timezone, language, photo };
}

export default function MyProfilePage() {
  const { refresh } = useUser();
  const [account, setAccount] = useState<Account | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [presence, setPresence] = useState<Presence | null>(null);
  const [notice, setNotice] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Account>("me/profile").then((a) => { setAccount(a); setDraft(draftOf(a)); })
      .catch((e: Error) => setNotice({ kind: "error", text: e.message }));
    api<Presence>("me/presence").then(setPresence).catch(() => undefined);
  }, []);

  if (!account || !draft) {
    return <main><h1>My profile</h1>{notice ? <p className="notice error">{notice.text}</p> : <p className="muted">Loading...</p>}</main>;
  }
  const set = (field: keyof Draft) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setDraft({ ...draft, [field]: event.target.value });
  const changed = (Object.keys(draft) as (keyof Draft)[]).filter((k) => draft[k] !== account[k]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!account || !draft || changed.length === 0) return;
    setBusy(true);
    try {
      const body: Record<string, unknown> = { version: account.version };
      for (const key of changed) body[key] = draft[key];
      const next = await api<Account>("me/profile", { method: "PUT", body });
      setAccount(next);
      setDraft(draftOf(next));
      setNotice({ kind: "ok", text: "Profile saved." });
      await refresh();
    } catch (e) {
      setNotice({ kind: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  async function choosePhoto(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !draft) return;
    try {
      setDraft({ ...draft, photo: await squarePhoto(file) });
    } catch {
      setNotice({ kind: "error", text: "That picture could not be read. Try a PNG or JPEG." });
    }
  }

  async function savePresence(body: unknown) {
    try {
      setPresence(await api<Presence>("me/presence", { method: "PUT", body }));
    } catch (e) {
      setNotice({ kind: "error", text: (e as Error).message });
    }
  }

  return (
    <main>
      <h1>My profile</h1>
      {notice && <p className={`notice ${notice.kind}`} role="status">{notice.text}</p>}
      <div className="grid">
        <section>
          <h2>Details</h2>
          <form onSubmit={(e) => void save(e)} className="profile-form">
            <div className="row profile-photo">
              {draft.photo
                ? <img src={draft.photo} alt="" width={72} height={72} className="photo" />
                : <span className={`avatar big ${account.role}`} aria-hidden="true">{account.display_name[0]}</span>}
              <div>
                <label className="button secondary">Choose photo
                  <input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={(e) => void choosePhoto(e)} />
                </label>
                {draft.photo && <button type="button" className="link" onClick={() => setDraft({ ...draft, photo: "" })}>Remove photo</button>}
              </div>
            </div>
            <label className="field">Full name<input required maxLength={120} value={draft.full_name} onChange={set("full_name")} /></label>
            <label className="field">Email<input type="email" maxLength={254} value={draft.email} onChange={set("email")} /></label>
            <label className="field">Phone<input type="tel" maxLength={20} value={draft.phone} onChange={set("phone")} /></label>
            <div className="row">
              <label className="field">Time zone<input value={draft.timezone} onChange={set("timezone")} placeholder="Asia/Kolkata" /></label>
              <label className="field">Language
                <select value={draft.language} onChange={set("language")}>
                  <option value="en">English</option><option value="hi">हिन्दी (Hindi)</option>
                </select>
              </label>
            </div>
            <button type="submit" disabled={busy || changed.length === 0}>{busy ? "Saving..." : "Save profile"}</button>
          </form>
          <dl className="facts">
            <dt>Username</dt><dd>{account.username}</dd>
            <dt>Staff name</dt><dd>{account.display_name} <span className="muted">(shown on assignments)</span></dd>
            <dt>Role</dt><dd>{ROLE_LABEL[account.role]}{account.designation ? ` · ${account.designation}` : ""}</dd>
            <dt>Last sign-in</dt><dd>{account.last_login_at ? new Date(account.last_login_at).toLocaleString("en-IN") : "-"}</dd>
          </dl>
          <p className="muted">Ask an admin to change your username, staff name, role or designation.</p>
        </section>
        <section>
          <h2>Password</h2>
          <PasswordForm onChanged={() => void refresh()} />
          <p className="muted">Last changed {new Date(account.password_changed_at).toLocaleDateString("en-IN")}.</p>
          {presence && (
            <>
              <h2>Availability</h2>
              <WorkingHours me={presence} save={(body) => void savePresence(body)} />
            </>
          )}
        </section>
      </div>
    </main>
  );
}
