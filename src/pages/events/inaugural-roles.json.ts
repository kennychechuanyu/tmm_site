import type { APIRoute } from "astro";
import { getEntry } from "astro:content";
import { slugOf } from "../../data/people";

// Use only the published programme. Private offers never determine public roles.
export const GET: APIRoute = async () => {
  const event = await getEntry("events", "interpretability-panel");
  if (!event?.data.date) throw new Error("Missing inaugural programme.");
  const { title, date, speakers = [], panelists = [], organizers = [], moderators = [], talks = [] } = event.data;
  const entries = new Map<string, Record<string, string>>();
  const names = new Map<string, string>();
  const add = (name: string, role: string, anchor: string) => {
    const key = slugOf(name);
    const roles = entries.get(key) ?? {};
    if (!key || (names.has(key) && names.get(key) !== name) || Object.hasOwn(roles, role)) {
      throw new Error("Review inaugural participant keys.");
    }
    names.set(key, name);
    roles[role] = anchor;
    entries.set(key, roles);
  };
  for (const person of organizers) add(person.name, person.organizerRole, "organizers");
  for (const person of moderators) add(person.name, "moderator", "moderators");
  for (const [group, role] of [[speakers, "speaker"], [panelists, "panelist"]] as const) {
    for (const person of group) {
      const session = talks.findIndex((talk) =>
        role === "speaker" ? talk.speaker === person.name : talk.panel.includes(person.name)
      );
      if (session < 0) throw new Error("Missing inaugural session.");
      add(person.name, role, `session-${session + 1}`);
    }
  }
  return Response.json({ title, date, url: `/events/${event.id}/`, entries: Object.fromEntries(entries) });
};
