"use client";

import type { Presence } from "../lib/api";

const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/** Working days and hours; outside them the AI agent covers this person's chats. */
export function WorkingHours({ me, save }: { me: Presence; save: (body: unknown) => void }) {
  return (
    <fieldset className="working-hours">
      <legend>Working hours ({me.timezone})</legend>
      <div className="row">
        {DAYS.map((d) => (
          <label key={d} className="day">
            <input type="checkbox" checked={me.days.includes(d)} onChange={(e) => save({
              hours: { days: e.target.checked ? [...me.days, d] : me.days.filter((x) => x !== d), start: me.start, end: me.end },
            })} />{d.charAt(0).toUpperCase() + d.slice(1)}
          </label>
        ))}
      </div>
      <div className="row">
        <label>From <input type="time" defaultValue={me.start}
          onBlur={(e) => { if (e.target.value && e.target.value !== me.start) save({ hours: { days: me.days, start: e.target.value, end: me.end } }); }} /></label>
        <label>To <input type="time" defaultValue={me.end}
          onBlur={(e) => { if (e.target.value && e.target.value !== me.end) save({ hours: { days: me.days, start: me.start, end: e.target.value } }); }} /></label>
      </div>
    </fieldset>
  );
}
