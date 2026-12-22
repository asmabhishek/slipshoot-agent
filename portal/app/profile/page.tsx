"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  api,
  type ApiError,
  type BusinessProfile,
  type Lang,
  type PerLanguage,
  type ProfileHistoryEntry,
  type ProfileView,
  type VoiceAgentStatus,
} from "../../lib/api";

const LANGS: { id: Lang; label: string }[] = [
  { id: "en", label: "English" },
  { id: "hi", label: "हिन्दी" },
  { id: "hinglish", label: "Hinglish" },
];
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
const DAY_NAMES: Record<string, string> = {
  mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday",
};
const TOPICS = [
  { id: "delivery", label: "Delivery" },
  { id: "returns", label: "Returns" },
  { id: "payment", label: "Payment" },
] as const;
const CHANNEL_NAMES: Record<string, string> = { whatsapp: "WhatsApp", voice: "Incoming calls (voice)" };
const time = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : "");

type Path = (string | number)[];

/** Returns a copy of `value` with the field at `path` replaced. */
function setIn<T>(value: T, path: Path, next: unknown): T {
  const [head, ...rest] = path;
  if (head === undefined) return next as T;
  const source = value as Record<string | number, unknown>;
  const copy = (Array.isArray(value) ? [...value] : { ...source }) as Record<string | number, unknown>;
  copy[head] = setIn(source[head], rest, next);
  return copy as T;
}

export default function ProfilePage() {
  const [view, setView] = useState<ProfileView | null>(null);
  const [draft, setDraft] = useState<BusinessProfile | null>(null);
  const [voice, setVoice] = useState<VoiceAgentStatus | null>(null);
  const [history, setHistory] = useState<ProfileHistoryEntry[]>([]);
  const [lang, setLang] = useState<Lang>("en");
  const [errors, setErrors] = useState<string[]>([]);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [saving, setSaving] = useState(false);

  const show = useCallback(async (loaded: ProfileView) => {
    setView(loaded);
    setDraft(loaded.profile);
    setVoice(loaded.voice_agent);
    setErrors([]);
    setHistory(await api<ProfileHistoryEntry[]>("profile/history"));
  }, []);

  useEffect(() => {
    api<ProfileView>("profile").then(show).catch((error: Error) =>
      setNotice({ text: `Cannot load the profile: ${error.message}`, error: true }));
  }, [show]);

  // While Foundry warms up a new version, poll so the banner turns ready or failed by itself.
  useEffect(() => {
    if (voice?.state !== "warming") return;
    const timer = setInterval(() => {
      api<VoiceAgentStatus>("profile/voice").then(setVoice).catch(() => undefined);
    }, 2000);
    return () => clearInterval(timer);
  }, [voice?.state]);

  if (!view || !draft) {
    return <main><p>{notice?.text ?? "Loading business profile..."}</p></main>;
  }

  const p = draft;
  const saved = view.profile;
  const dirty = JSON.stringify(p) !== JSON.stringify(saved);
  const enabled = new Set(p.languages.enabled);
  const update = (path: Path, value: unknown) =>
    setDraft((current) => (current ? setIn(current, path, value) : current));

  async function save() {
    setSaving(true);
    try {
      const result = await api<ProfileView>("profile", {
        method: "PUT",
        body: { expected_version: saved.version, profile: p },
      });
      await show(result);
      setNotice({ text: `Saved as version ${result.profile.version}. Chats use it from the next message.`, error: false });
    } catch (error) {
      setErrors((error as ApiError).errors ?? []);
      setNotice({ text: `Not saved: ${(error as Error).message}`, error: true });
    } finally {
      setSaving(false);
    }
  }

  async function restore(version: number) {
    if (!window.confirm(`Restore version ${version}? It is saved as a new version; nothing is deleted.`)) return;
    try {
      const result = await api<ProfileView>(`profile/restore/${version}`, {
        method: "POST",
        body: { expected_version: saved.version },
      });
      await show(result);
      setNotice({ text: `Version ${version} restored as version ${result.profile.version}.`, error: false });
    } catch (error) {
      setNotice({ text: `Restore failed: ${(error as Error).message}`, error: true });
    }
  }

  async function publish() {
    try {
      setVoice(await api<VoiceAgentStatus>("profile/voice/publish", { method: "POST" }));
    } catch (error) {
      setNotice({ text: `Publish failed: ${(error as Error).message}`, error: true });
    }
  }

  const perLang = (label: string, path: Path, value: PerLanguage, opts: { multiline?: boolean; hint?: string } = {}) => (
    <LangField label={label} lang={lang} enabled={enabled.has(lang)} value={value[lang] ?? ""}
      multiline={opts.multiline} hint={opts.hint} onChange={(v) => update([...path, lang], v)} />
  );

  return (
    <main>
      <p className="eyebrow">LOCAL DEVELOPMENT / NO SIGN-IN YET</p>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h1>Business profile</h1>
        <Link href="/">← Back to the portal</Link>
      </div>
      <p className="muted">
        One profile for every channel: WhatsApp, incoming calls and future providers. Prices, stock, the YES order
        confirmation, the AI disclosure and privacy rules are fixed and cannot be changed here.
      </p>

      <VoiceBanner status={voice} onPublish={publish} />

      {notice && <p className={`notice${notice.error ? " error" : ""}`} role="status">{notice.text}</p>}
      {errors.length > 0 && (
        <div className="notice error" role="alert">
          <b>Fix these before saving:</b>
          <ul>{errors.map((e) => <li key={e}>{e}</li>)}</ul>
        </div>
      )}
      {view.warnings.length > 0 && (
        <div className="notice warn">
          <b>Worth checking (saved anyway):</b>
          <ul>{view.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>
      )}

      <div className="savebar">
        <span>
          <b>{saved.business_id}</b> · version {saved.version} · saved by {saved.updated_by} · {time(saved.updated_at)}
          {dirty && <span className="pill warn" style={{ marginLeft: ".5rem" }}>unsaved changes</span>}
        </span>
        <span className="row">
          <span className="muted">Text in:</span>
          <span className="tabs" role="tablist" aria-label="Language">
            {LANGS.map((l) => (
              <button key={l.id} role="tab" aria-selected={lang === l.id} className={lang === l.id ? "active" : ""}
                onClick={() => setLang(l.id)}>
                {l.label}{enabled.has(l.id) ? "" : " (off)"}
              </button>
            ))}
          </span>
          <button className="secondary" disabled={!dirty || saving} onClick={() => { setDraft(saved); setErrors([]); }}>
            Discard
          </button>
          <button disabled={!dirty || saving} onClick={() => void save()}>{saving ? "Saving..." : "Save profile"}</button>
        </span>
      </div>

      <div className="grid">
        <section aria-labelledby="identity">
          <h2 id="identity">Identity</h2>
          <Field label="Business name">
            <input value={p.identity.name} maxLength={80} onChange={(e) => update(["identity", "name"], e.target.value)} />
          </Field>
          <Field label="Assistant name" hint="Optional. Customers hear: I'm <name>, the AI assistant of <business>.">
            <input value={p.identity.assistant_name} maxLength={40}
              onChange={(e) => update(["identity", "assistant_name"], e.target.value)} />
          </Field>
          <Field label="Currency"><input value={p.identity.currency} disabled /></Field>
          {perLang("What you sell", ["identity", "offering"], p.identity.offering,
            { hint: "A short phrase, such as home decor. Also tells the model what customers may ask about." })}
          {perLang("Example products", ["identity", "examples"], p.identity.examples)}
          {perLang("About the business", ["identity", "about"], p.identity.about, { multiline: true })}
        </section>

        <section aria-labelledby="style">
          <h2 id="style">Voice and tone</h2>
          <Toggle label="Same tone and assistant name on every channel" checked={p.style.same_for_all_channels}
            onChange={(v) => update(["style", "same_for_all_channels"], v)} />
          <Field label="Tone" hint="For example: warm, respectful and helpful, never pushy.">
            <input value={p.style.tone} maxLength={200} onChange={(e) => update(["style", "tone"], e.target.value)} />
          </Field>
          <div className="row">
            <Field label="Formality">
              <select value={p.style.formality} onChange={(e) => update(["style", "formality"], e.target.value)}>
                <option value="friendly">Friendly</option>
                <option value="neutral">Neutral</option>
                <option value="formal">Formal</option>
              </select>
            </Field>
            <Field label="Emoji">
              <select value={p.style.emoji} onChange={(e) => update(["style", "emoji"], e.target.value)}>
                <option value="none">None</option>
                <option value="light">Light</option>
              </select>
            </Field>
          </div>
          <Field label="Words to avoid" hint="Comma separated.">
            <input value={p.style.avoid_words.join(", ")} onChange={(e) => update(["style", "avoid_words"],
              e.target.value.split(",").map((w) => w.trim()).filter(Boolean))} />
          </Field>
          {!p.style.same_for_all_channels && view.channels.map((c) => (
            <fieldset key={c}>
              <legend>{CHANNEL_NAMES[c] ?? c}</legend>
              <Field label="Assistant name" hint="Blank uses the shared one.">
                <input value={p.channels[c]?.assistant_name ?? ""} maxLength={40}
                  onChange={(e) => update(["channels", c, "assistant_name"], e.target.value)} />
              </Field>
              <Field label="Tone" hint="Blank uses the shared one.">
                <input value={p.channels[c]?.tone ?? ""} maxLength={200}
                  onChange={(e) => update(["channels", c, "tone"], e.target.value)} />
              </Field>
            </fieldset>
          ))}
        </section>

        <section aria-labelledby="languages">
          <h2 id="languages">Languages</h2>
          <div className="row">
            {LANGS.map((l) => (
              <label key={l.id} className="check">
                <input type="checkbox" checked={enabled.has(l.id)} onChange={(e) => update(["languages", "enabled"],
                  LANGS.map((x) => x.id).filter((x) => (x === l.id ? e.target.checked : enabled.has(x))))} />
                {l.label}
              </label>
            ))}
          </div>
          <Field label="Default language" hint="Used when a customer writes in a language that is switched off.">
            <select value={p.languages.default} onChange={(e) => update(["languages", "default"], e.target.value)}>
              {LANGS.map((l) => <option key={l.id} value={l.id} disabled={!enabled.has(l.id)}>{l.label}</option>)}
            </select>
          </Field>
        </section>

        <section aria-labelledby="greeting">
          <h2 id="greeting">Greeting</h2>
          <p className="muted">Leave blank for the standard greeting. A custom greeting must say it is an AI assistant.</p>
          <Toggle label="Same greeting on every channel" checked={p.greeting.same_for_all_channels}
            onChange={(v) => update(["greeting", "same_for_all_channels"], v)} />
          {perLang("Greeting", ["greeting", "text"], p.greeting.text, { multiline: true })}
          {!p.greeting.same_for_all_channels && view.channels.map((c) => (
            <fieldset key={c}>
              <legend>{CHANNEL_NAMES[c] ?? c}</legend>
              <LangField label="Greeting" lang={lang} enabled={enabled.has(lang)} multiline
                hint="Blank uses the shared greeting." value={p.channels[c]?.greeting?.[lang] ?? ""}
                onChange={(v) => update(["channels", c, "greeting", lang], v)} />
            </fieldset>
          ))}
        </section>

        <section aria-labelledby="hours">
          <h2 id="hours">Opening hours</h2>
          <Toggle label="Tell customers when the team is not available" checked={p.hours.enabled}
            onChange={(v) => update(["hours", "enabled"], v)} />
          <p className="muted">The assistant still answers at any time; outside these hours it adds the message below.</p>
          <Field label="Time zone">
            <input value={p.hours.timezone} onChange={(e) => update(["hours", "timezone"], e.target.value)} />
          </Field>
          <table>
            <tbody>
              {DAYS.map((d) => {
                const day = p.hours.weekly[d];
                return (
                  <tr key={d}>
                    <td>{DAY_NAMES[d]}</td>
                    <td>
                      <label className="check">
                        <input type="checkbox" checked={day !== null} onChange={(e) =>
                          update(["hours", "weekly", d], e.target.checked ? { open: "10:00", close: "19:00" } : null)} />
                        open
                      </label>
                    </td>
                    <td>{day && (
                      <span className="row">
                        <input type="time" aria-label={`${DAY_NAMES[d]} opens`} value={day.open}
                          onChange={(e) => update(["hours", "weekly", d, "open"], e.target.value)} />
                        to
                        <input type="time" aria-label={`${DAY_NAMES[d]} closes`} value={day.close}
                          onChange={(e) => update(["hours", "weekly", d, "close"], e.target.value)} />
                      </span>
                    )}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {perLang("Message outside opening hours", ["hours", "closed_message"], p.hours.closed_message, { multiline: true })}
        </section>

        <section aria-labelledby="handover">
          <h2 id="handover">Hand over to a person</h2>
          <div className="row">
            <Field label="Contact phone">
              <input value={p.handover.contact_phone} onChange={(e) => update(["handover", "contact_phone"], e.target.value)} />
            </Field>
            <Field label="Contact email">
              <input value={p.handover.contact_email} onChange={(e) => update(["handover", "contact_email"], e.target.value)} />
            </Field>
          </div>
          <Field label="Pass orders above this total to a person (₹)" hint="0 means never.">
            <input type="number" min={0} value={p.handover.order_total_above}
              onChange={(e) => update(["handover", "order_total_above"], Number(e.target.value) || 0)} />
          </Field>
          {perLang("Message when handing over", ["handover", "message"], p.handover.message,
            { multiline: true, hint: "Blank uses the standard message." })}
        </section>

        <section className="wide" aria-labelledby="policies">
          <h2 id="policies">Policies</h2>
          <p className="muted">Delivery fees and the free-delivery threshold come from the catalogue; keep this text consistent.</p>
          <div className="grid three">
            {TOPICS.map((t) => (
              <div key={t.id}>{perLang(t.label, ["policies", t.id], p.policies[t.id], { multiline: true })}</div>
            ))}
          </div>
        </section>

        <section className="wide" aria-labelledby="history">
          <h2 id="history">Version history</h2>
          <table>
            <thead><tr><th>Version</th><th>Saved by</th><th>When</th><th /></tr></thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.version}>
                  <td>
                    v{h.version}
                    {h.version === saved.version && <span className="pill" style={{ marginLeft: ".4rem" }}>current</span>}
                  </td>
                  <td>{h.updated_by}</td>
                  <td>{time(h.updated_at)}</td>
                  <td>{h.version !== saved.version &&
                    <button className="secondary" onClick={() => void restore(h.version)}>Restore</button>}</td>
                </tr>
              ))}
              {history.length === 0 &&
                <tr><td colSpan={4} className="muted">No earlier versions yet. The first save keeps the current one.</td></tr>}
            </tbody>
          </table>
        </section>
      </div>
    </main>
  );
}

function VoiceBanner({ status, onPublish }: { status: VoiceAgentStatus | null; onPublish: () => void }) {
  if (!status) return null;
  const name = <code>{status.agent_name}</code>;
  switch (status.state) {
    case "warming":
      return (
        <div className="notice warn voice" role="status" aria-live="polite">
          <span className="spinner" aria-hidden />
          <span>
            <b>Warming up the voice agent…</b> Publishing profile v{status.profile_version} to Foundry as {name}.
            Calls keep using the previous version until this finishes, usually within a minute.
          </span>
        </div>
      );
    case "ready":
      return (
        <div className="notice voice" role="status" aria-live="polite">
          <span>
            <b>Voice agent ready.</b> {name} version {status.agent_version} answers calls with profile
            v{status.profile_version}. <span className="muted">{time(status.updated_at)}</span>
          </span>
        </div>
      );
    case "failed":
      return (
        <div className="notice error voice" role="alert">
          <span><b>Voice agent not updated.</b> {status.error} Calls still use the last working version.</span>
          <button onClick={onPublish}>Try again</button>
        </div>
      );
    case "idle":
      return (
        <div className="notice voice">
          <span>Voice agent {name} is published to Foundry each time you save.</span>
          <button className="secondary" onClick={onPublish}>Publish now</button>
        </div>
      );
    default:
      return (
        <p className="notice voice">
          Voice agent not configured: set SALESAGENT_FOUNDRY_PROJECT_ENDPOINT to publish this profile for incoming calls.
        </p>
      );
  }
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small className="muted">{hint}</small>}
    </label>
  );
}

function LangField({ label, lang, enabled, value, multiline, hint, onChange }: {
  label: string;
  lang: Lang;
  enabled: boolean;
  value: string;
  multiline?: boolean;
  hint?: string;
  onChange: (value: string) => void;
}) {
  const full = `${label} (${LANGS.find((l) => l.id === lang)?.label})`;
  return (
    <Field label={full} hint={enabled ? hint : "This language is switched off; text is kept but not used."}>
      {multiline
        ? <textarea rows={3} value={value} onChange={(e) => onChange(e.target.value)} />
        : <input value={value} onChange={(e) => onChange(e.target.value)} />}
    </Field>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (value: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
