"use client";

import Link from "next/link";
import { pageEyebrow, pageTitle, secondary } from "@/components/styles";
import { useEffect, useMemo, useState } from "react";
import { Button, Message } from "@/components/ui";
import { timelineApi } from "@/lib/life/timeline/api";
import { profileApi, type Profile } from "@/lib/profile";
import { initialWindow } from "@/lib/life/timeline/dates";
import type { Category, EventInput, PartialDate, TimelineEvent } from "@/lib/life/timeline/types";
import { CategoryManager } from "./CategoryManager";
import { EventDetails } from "./EventDetails";
import { EventForm } from "./EventForm";
import { TimelineView } from "./TimelineView";

type Data = { events: TimelineEvent[]; categories: Category[]; profile: Profile };

/** What the side panel shows. */
type Panel =
  | { mode: "view" | "edit"; id: string }
  | { mode: "new"; start?: PartialDate }
  | { mode: "categories" }
  | null;

const PANEL_TITLES = { view: "Event details", edit: "Edit event", new: "New event", categories: "Categories" };

export function TimelineModule() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>(null);

  // Bumped by "Try again" to reload without refreshing the page.
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    Promise.all([timelineApi.listEvents(), timelineApi.listCategories(), profileApi.get()])
      .then(([events, categories, profile]) => setData({ events, categories, profile }))
      .catch((e: Error) => setError(`Could not load the timeline: ${e.message}`));
  }, [attempt]);

  const home = useMemo(() => initialWindow(data?.profile.birth_date ?? null), [data?.profile.birth_date]);

  if (error) {
    return (
      <div className="flex flex-col items-start gap-3 p-6">
        <Message kind="error">{error}</Message>
        <Button
          type="button"
          onClick={() => {
            setError(null);
            setAttempt((n) => n + 1);
          }}
        >
          Try again
        </Button>
      </div>
    );
  }
  if (!data) return <p className="p-6 text-sm text-zinc-500">Loading timeline…</p>;

  const setEvents = (update: (events: TimelineEvent[]) => TimelineEvent[]) =>
    setData((d) => d && { ...d, events: update(d.events) });

  async function create(input: EventInput) {
    const created = await timelineApi.createEvent(input);
    setEvents((events) => [...events, created]);
    setPanel({ mode: "view", id: created.id });
  }

  async function update(id: string, input: EventInput) {
    const updated = await timelineApi.updateEvent(id, input);
    setEvents((events) => events.map((e) => (e.id === id ? updated : e)));
    setPanel({ mode: "view", id });
  }

  async function remove(id: string) {
    await timelineApi.deleteEvent(id);
    setEvents((events) => events.filter((e) => e.id !== id));
    setPanel(null);
  }

  const setCategories = (update: (categories: Category[]) => Category[]) =>
    setData((d) => d && { ...d, categories: update(d.categories) });
  const byName = (a: Category, b: Category) => a.name.localeCompare(b.name);

  const categoryActions = {
    onCreate: async (input: Omit<Category, "id">) => {
      const created = await timelineApi.createCategory(input);
      setCategories((categories) => [...categories, created].sort(byName));
    },
    onUpdate: async (id: string, input: Omit<Category, "id">) => {
      const updated = await timelineApi.updateCategory(id, input);
      setCategories((categories) => categories.map((c) => (c.id === id ? updated : c)).sort(byName));
    },
    onDelete: async (id: string) => {
      await timelineApi.deleteCategory(id);
      setCategories((categories) => categories.filter((c) => c.id !== id));
      // Mirrors the database: the events stay, without a category.
      setEvents((events) => events.map((e) => (e.category_id === id ? { ...e, category_id: null } : e)));
    },
  };

  const selected =
    panel?.mode === "view" || panel?.mode === "edit" ? data.events.find((e) => e.id === panel.id) : undefined;

  return (
    <div className="flex flex-1 flex-col gap-4 px-4 py-5 md:flex-row md:gap-8 md:px-10 md:py-9">
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <header className="mb-2">
          <p className={pageEyebrow}>Life</p>
          <h1 className={pageTitle}>Timeline</h1>
        </header>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setPanel({ mode: "new" })}
            className="h-9 rounded-[10px] bg-[#ff6b57] px-3.5 text-[13px] font-semibold text-white hover:bg-[#f25a46] disabled:opacity-40"
          >
            Add event
          </button>
          <button
            type="button"
            onClick={() => setPanel({ mode: "categories" })}
            className={secondary}
          >
            Categories
          </button>
          <p className="text-xs text-[#6e6e73]">Or double-click the timeline to add an event on that day.</p>
        </div>
        {data.events.length === 0 && (
          <p className="text-sm text-[#6e6e73]">No events yet. Your timeline is empty.</p>
        )}
        {!data.profile.birth_date && (
          <p className="text-sm text-[#6e6e73]">
            Tip: set your birth date in{" "}
            <Link href="/settings" className="underline">
              Settings
            </Link>{" "}
            to open the timeline on your life.
          </p>
        )}
        <TimelineView
          events={data.events}
          categories={data.categories}
          home={home}
          selectedId={selected?.id ?? null}
          onSelect={(id) => setPanel(id ? { mode: "view", id } : null)}
          onAdd={(start) => setPanel({ mode: "new", start })}
        />
      </div>
      {panel && (panel.mode === "new" || panel.mode === "categories" || selected) && (
        <aside
          aria-label={PANEL_TITLES[panel.mode]}
          className="flex w-full flex-col gap-4 self-start overflow-y-auto rounded-2xl border border-[#e6e6ea] bg-white p-5 md:w-80 md:shrink-0 dark:border-zinc-800 dark:bg-zinc-900"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium tracking-wide text-zinc-500 uppercase">{PANEL_TITLES[panel.mode]}</p>
            <button
              type="button"
              onClick={() => setPanel(null)}
              aria-label="Close panel"
              className="rounded-md px-2 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              ×
            </button>
          </div>
          {panel.mode === "categories" && <CategoryManager categories={data.categories} {...categoryActions} />}
          {panel.mode === "new" && (
            <EventForm
              // A new double-click starts a fresh form.
              key={panel.start ?? "new"}
              initial={{ start: panel.start }}
              categories={data.categories}
              submitLabel="Add event"
              onSave={create}
              onCancel={() => setPanel(null)}
            />
          )}
          {panel.mode === "edit" && selected && (
            <EventForm
              key={selected.id}
              initial={selected}
              categories={data.categories}
              submitLabel="Save changes"
              onSave={(input) => update(selected.id, input)}
              onCancel={() => setPanel({ mode: "view", id: selected.id })}
            />
          )}
          {panel.mode === "view" && selected && (
            <EventDetails
              key={selected.id}
              event={selected}
              category={data.categories.find((c) => c.id === selected.category_id)}
              onEdit={() => setPanel({ mode: "edit", id: selected.id })}
              onDelete={() => remove(selected.id)}
            />
          )}
        </aside>
      )}
    </div>
  );
}
