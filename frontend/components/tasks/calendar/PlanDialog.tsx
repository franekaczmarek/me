"use client";

import { useEffect, useState } from "react";
import { meta, primary, secondary, sectionTitle } from "@/components/styles";
import { Message } from "@/components/ui";
import { calendarApi } from "@/lib/tasks/calendar/api";
import { clock, defaultPlan, EVERY_DAY, hasChores, ITEM_KINDS, KINDS, newItem, planProblem, WEEKDAYS } from "@/lib/tasks/calendar/plan";
import type { BlockKind, PlanForm, PlanInput, PlanItem, PlanPreview, PlanWork, WeekPlan } from "@/lib/tasks/calendar/types";
import { shortDay } from "@/lib/tasks/calendar/format";
import { addDays, formatMinutes } from "@/lib/tasks/todo/format";
import { WeekdayPicker } from "./WeekdayPicker";

const field = "h-9 rounded-[10px] border border-[#e6e6ea] bg-white px-2.5 text-sm outline-none focus:border-[#ff6b57] dark:border-zinc-700 dark:bg-zinc-950 dark:text-zinc-100";
const row = "relative flex flex-wrap items-center gap-x-3 gap-y-2 rounded-[14px] bg-[#f4f4f6] p-3 dark:bg-zinc-800/60";
const small = "flex items-center gap-1.5 text-xs text-[#6e6e73] dark:text-zinc-400";
const remove = "grid size-8 place-items-center rounded-lg text-lg text-[#6e6e73] hover:bg-[#ececf0] dark:text-zinc-400 dark:hover:bg-zinc-700";

const input = ({ name, starts_on, ends_on, form }: WeekPlan): PlanInput => ({ name, starts_on, ends_on, form });

type Props = {
  today: string;
  /** The plan to open: the one holding on this day. */
  day: string;
  onClose: () => void;
  /** `created` = a new plan, not a change of one. */
  onSaved: (created: boolean) => void;
};

/** Describe a typical week, see it laid out with the time left, then save it for a period. */
export function PlanDialog({ today, day, onClose, onSaved }: Props) {
  const [plans, setPlans] = useState<WeekPlan[] | null>(null);
  const [fresh, setFresh] = useState<PlanInput | null>(null);
  const [planId, setPlanId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PlanInput | null>(null);
  const [preview, setPreview] = useState<PlanPreview | null>(null);
  const [shorten, setShorten] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    Promise.all([calendarApi.plans(), calendarApi.schedule().catch(() => null)])
      .then(([found, schedule]) => {
        if (!current) return;
        const blank = defaultPlan(today, schedule);
        const open = found.find((p) => p.starts_on <= day && (!p.ends_on || day <= p.ends_on));
        setPlans(found);
        setFresh(blank);
        setPlanId(open?.id ?? null);
        setDraft(open ? input(open) : blank);
      })
      .catch((e: Error) => current && setError(`Could not load your plans: ${e.message}`));
    return () => {
      current = false;
    };
  }, [today, day]);

  // Any change makes the shown preview out of date.
  function change(next: Partial<PlanInput>) {
    setPreview(null);
    setError(null);
    setDraft((d) => d && { ...d, ...next });
  }
  const changeForm = (next: (f: PlanForm) => Partial<PlanForm>) => {
    setPreview(null);
    setError(null);
    setDraft((d) => d && { ...d, form: { ...d.form, ...next(d.form) } });
  };
  const changeWork = (at: number, next: Partial<PlanWork>) => changeForm((f) => ({ work: f.work.map((w, i) => (i === at ? { ...w, ...next } : w)) }));
  const changeItem = (at: number, next: Partial<PlanItem>) => changeForm((f) => ({ items: f.items.map((x, i) => (i === at ? { ...x, ...next } : x)) }));

  function pick(id: string) {
    const plan = plans?.find((p) => p.id === id);
    setPlanId(plan?.id ?? null);
    setDraft(plan ? input(plan) : fresh);
    setPreview(null);
    setConfirming(false);
    setError(null);
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function show(e: React.FormEvent) {
    e.preventDefault();
    const problem = planProblem(draft!);
    if (problem) return setError(problem);
    run(async () => {
      setPreview(await calendarApi.previewPlan(draft!, planId));
      setShorten(false);
    });
  }

  const save = () =>
    run(async () => {
      await calendarApi.savePlan(planId, draft!, shorten);
      onSaved(planId === null);
      onClose();
    });

  const drop = () =>
    run(async () => {
      await calendarApi.deletePlan(planId!);
      onSaved(false);
      onClose();
    });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Week plan"
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-900/40 p-2 backdrop-blur-sm md:p-4"
      onKeyDown={(e) => e.key === "Escape" && !busy && onClose()}
    >
      <div className="flex max-h-[94vh] w-full max-w-3xl flex-col gap-5 overflow-y-auto rounded-2xl bg-white p-4 shadow-2xl md:p-6 dark:bg-zinc-900">
        <header className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold text-stone-900 dark:text-zinc-100">Week plan</h2>
            <p className={meta}>Describe a typical week. You&apos;ll see it laid out before anything is saved.</p>
          </div>
          <button type="button" aria-label="Close" autoFocus onClick={onClose} disabled={busy} className={remove}>
            ×
          </button>
        </header>

        {!draft && (error ? <Message kind="error">{error}</Message> : <p className={meta}>Loading…</p>)}
        {draft && (
          <form onSubmit={show} noValidate className="flex flex-col gap-5">
            {plans!.length > 0 && (
              <label className={small}>
                Plan
                <select aria-label="Plan" value={planId ?? ""} onChange={(e) => pick(e.target.value)} className={`min-w-0 flex-1 ${field}`}>
                  {plans!.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({shortDay(p.starts_on)} – {p.ends_on ? shortDay(p.ends_on) : "no end"})
                    </option>
                  ))}
                  <option value="">+ New plan</option>
                </select>
              </label>
            )}

            <div className="flex flex-wrap gap-3">
              <label className={small}>
                Name
                <input aria-label="Plan name" value={draft.name} maxLength={100} onChange={(e) => change({ name: e.target.value })} className={`w-40 ${field}`} />
              </label>
              <label className={small}>
                From
                <input type="date" aria-label="First day of the plan" value={draft.starts_on} onChange={(e) => change({ starts_on: e.target.value })} className={field} />
              </label>
              <label className={small}>
                to
                <input type="date" aria-label="Last day of the plan" value={draft.ends_on ?? ""} min={draft.starts_on} onChange={(e) => change({ ends_on: e.target.value || null })} className={field} />
                {!draft.ends_on && "no end"}
              </label>
            </div>

            <section aria-label="Sleep" className="flex flex-col gap-2">
              <h3 className={sectionTitle}>Sleep and breaks</h3>
              <div className={row}>
                <label className={small}>
                  Asleep from
                  <input type="time" aria-label="Sleep from" value={draft.form.sleep_start.slice(0, 5)} onChange={(e) => changeForm(() => ({ sleep_start: e.target.value }))} className={field} />
                </label>
                <label className={small}>
                  to
                  <input type="time" aria-label="Sleep to" value={draft.form.sleep_end.slice(0, 5)} onChange={(e) => changeForm(() => ({ sleep_end: e.target.value }))} className={field} />
                </label>
                <label className={small}>
                  Break between things
                  <select aria-label="Break between things" value={draft.form.buffer_min} onChange={(e) => changeForm(() => ({ buffer_min: Number(e.target.value) }))} className={field}>
                    {[...new Set([0, 5, 10, 15, 20, 30, draft.form.buffer_min])].sort((a, b) => a - b).map((m) => (
                      <option key={m} value={m}>
                        {m ? `${m} min` : "none"}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </section>

            <section aria-label="Work" className="flex flex-col gap-2">
              <h3 className={sectionTitle}>Work</h3>
              {draft.form.work.map((w, i) => (
                <div key={i} role="group" aria-label={`Work hours ${i + 1}`} className={row}>
                  <WeekdayPicker label="Work days" days={w.days} onChange={(days) => changeWork(i, { days })} />
                  <label className={small}>
                    <input type="time" aria-label="Work from" value={w.start.slice(0, 5)} onChange={(e) => changeWork(i, { start: e.target.value })} className={field} />
                    –
                    <input type="time" aria-label="Work to" value={w.end.slice(0, 5)} onChange={(e) => changeWork(i, { end: e.target.value })} className={field} />
                  </label>
                  {minutesField("Getting ready", w.prep_min, 0, (prep_min) => changeWork(i, { prep_min }))}
                  {minutesField("Commute, one way", w.commute_min, 0, (commute_min) => changeWork(i, { commute_min }))}
                  <button type="button" aria-label={`Remove work hours ${i + 1}`} onClick={() => changeForm((f) => ({ work: f.work.filter((_, n) => n !== i) }))} className={`absolute right-2 bottom-2.5 ${remove}`}>
                    ×
                  </button>
                </div>
              ))}
              <button
                type="button"
                onClick={() => changeForm((f) => ({ work: [...f.work, { days: [1, 2, 3, 4, 5], start: "09:00", end: "17:00", prep_min: 30, commute_min: 0 }] }))}
                className={`self-start ${secondary}`}
              >
                {draft.form.work.length ? "+ Other hours" : "+ Work"}
              </button>
            </section>

            <section aria-label="Meals and activities" className="flex flex-col gap-2">
              <h3 className={sectionTitle}>Meals, study, activities, chores</h3>
              <p className={meta}>Leave the time empty to put a thing wherever it fits.</p>
              {draft.form.items.map((item, i) => (
                <div key={i} role="group" aria-label={item.title || `Activity ${i + 1}`} className={row}>
                  <input aria-label="Title" placeholder="e.g. Gym" value={item.title} maxLength={100} onChange={(e) => changeItem(i, { title: e.target.value })} className={`w-36 ${field}`} />
                  <select aria-label="Kind" value={item.kind} onChange={(e) => changeItem(i, { kind: e.target.value as BlockKind })} className={field}>
                    {ITEM_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {KINDS[k].label}
                      </option>
                    ))}
                  </select>
                  {minutesField("For", item.minutes, 5, (minutes) => changeItem(i, { minutes }))}
                  <label className={small}>
                    at
                    <input type="time" aria-label="At" value={item.start?.slice(0, 5) ?? ""} onChange={(e) => changeItem(i, { start: e.target.value || null })} className={field} />
                  </label>
                  <WeekdayPicker label="Days" days={item.days} onChange={(days) => changeItem(i, { days })} />
                  <button type="button" aria-label={`Remove ${item.title || `activity ${i + 1}`}`} onClick={() => changeForm((f) => ({ items: f.items.filter((_, n) => n !== i) }))} className={`absolute right-2 bottom-2.5 ${remove}`}>
                    ×
                  </button>
                </div>
              ))}
              <button type="button" onClick={() => changeForm((f) => ({ items: [...f.items, newItem()] }))} className={`self-start ${secondary}`}>
                + Activity
              </button>
              {!hasChores(draft.form) && <p className={meta}>There is no time for chores: To-do will show 0 minutes for tasks while this plan runs.</p>}
            </section>

            {error && <Message kind="error">{error}</Message>}
            {preview && <WeekPreview preview={preview} startsOn={draft.starts_on} shorten={shorten} onShorten={setShorten} />}
            {preview && planId && <p className={meta}>Blocks you moved for every week go back to these times. Days changed on their own stay changed.</p>}

            <footer className="flex flex-wrap items-center justify-end gap-2">
              {planId &&
                (confirming ? (
                  <span className="mr-auto flex items-center gap-2 text-sm text-stone-700 dark:text-zinc-300">
                    Delete this plan?
                    <button type="button" disabled={busy} onClick={drop} className={`${secondary} !text-red-600`}>
                      Delete
                    </button>
                    <button type="button" onClick={() => setConfirming(false)} className={secondary}>
                      Keep
                    </button>
                  </span>
                ) : (
                  <button type="button" onClick={() => setConfirming(true)} className={`mr-auto ${secondary}`}>
                    Delete…
                  </button>
                ))}
              <button type="submit" disabled={busy} className={preview ? secondary : primary}>
                {busy && !preview ? "Laying it out…" : "Show my week"}
              </button>
              {preview && (
                <button type="button" disabled={busy || !!preview.blocked_by || (!!preview.shortens && !shorten)} onClick={save} className={primary}>
                  Save plan
                </button>
              )}
            </footer>
          </form>
        )}
      </div>
    </div>
  );
}

/** A number of minutes with its label (a function, not a component, so the input keeps its focus). */
function minutesField(label: string, value: number, min: number, onChange: (minutes: number) => void) {
  return (
    <label className={small}>
      {label}
      <input
        type="number"
        aria-label={`${label} (minutes)`}
        inputMode="numeric"
        min={min}
        step={5}
        value={value || (min ? "" : 0)}
        onChange={(e) => onChange(Math.max(0, Math.round(Number(e.target.value))))}
        className={`w-16 ${field}`}
      />
      min
    </label>
  );
}

const SCALE = 0.25;

function WeekPreview({ preview, startsOn, shorten, onShorten }: { preview: PlanPreview; startsOn: string; shorten: boolean; onShorten: (yes: boolean) => void }) {
  const free = preview.days.reduce((sum, d) => sum + d.free_min, 0);
  return (
    <section aria-label="Preview" className="flex flex-col gap-3">
      <h3 className={sectionTitle}>Your week: {formatMinutes(free)} free</h3>
      <div className="overflow-x-auto">
        <div className="grid min-w-[34rem] grid-cols-7 gap-1.5">
          {EVERY_DAY.map((weekday) => {
            const day = preview.days.find((d) => d.weekday === weekday);
            return (
              <div key={weekday} role="group" aria-label={WEEKDAYS[weekday - 1]} className="flex flex-col gap-1">
                <p className="text-center text-xs text-[#6e6e73] dark:text-zinc-400">
                  <span className="block font-semibold text-stone-900 dark:text-zinc-100">{WEEKDAYS[weekday - 1]}</span>
                  {formatMinutes(day?.free_min ?? 0)} free
                </p>
                <div className="relative overflow-hidden rounded-lg bg-[#f4f4f6] dark:bg-zinc-800/60" style={{ height: 1440 * SCALE }}>
                  {preview.blocks
                    .filter((b) => b.weekday === weekday)
                    .map((b) => (
                      <div
                        key={b.key}
                        title={`${b.title} ${clock(b.start_min)}–${clock(b.end_min)}`}
                        className="absolute inset-x-0 overflow-hidden border-l-2 px-1 text-[9px] leading-[11px] text-stone-700 dark:text-zinc-200"
                        style={{ top: b.start_min * SCALE, height: Math.max((b.end_min - b.start_min) * SCALE - 1, 3), background: `${KINDS[b.kind].color}40`, borderColor: KINDS[b.kind].color }}
                      >
                        {b.end_min - b.start_min >= 45 && b.title}
                      </div>
                    ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {preview.conflicts.length > 0 && (
        <div className="rounded-xl bg-[#fdf3d8] px-3 py-2 text-sm text-[#8a6610] dark:bg-[#f2c14e]/15 dark:text-[#f2d58a]">
          <p className="font-semibold">Didn&apos;t fit</p>
          <ul>
            {preview.conflicts.map((c, i) => (
              <li key={i}>
                {WEEKDAYS[c.weekday - 1]}: {c.title} ({formatMinutes(c.minutes)}). {c.reason}
              </li>
            ))}
          </ul>
        </div>
      )}
      {preview.blocked_by && (
        <Message kind="error">
          “{preview.blocked_by.name}” starts on {shortDay(preview.blocked_by.starts_on)}. End this plan before that day, or delete that one.
        </Message>
      )}
      {preview.shortens && (
        <label className="flex items-center gap-2 text-sm text-stone-800 dark:text-zinc-200">
          <input type="checkbox" className="size-4 accent-[#ff6b57]" checked={shorten} onChange={(e) => onShorten(e.target.checked)} />
          End “{preview.shortens.name}” on {shortDay(addDays(startsOn, -1))}
        </label>
      )}
    </section>
  );
}
