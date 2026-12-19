import { defineCollection } from "astro:content";
import { z } from "astro/zod";
import { glob } from "astro/loaders";

const news = defineCollection({
  loader: glob({ pattern: "**/*.md", base: "./src/content/news" }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    date: z.coerce.date(),
    summary: z.string().optional(),
    author: z.string().optional(),
    type: z.enum(["meeting-notes", "announcement", "update"]).default("update"),
    featured: z.boolean().default(false),
    ogImage: z.string().optional(),
    participants: z.array(z.string()).optional(),
  }),
});

const personSchema = z.object({
  name: z.string(),
  institution: z.string(),
  photo: z.string().optional(),
  photoCredit: z.string().optional(),
  photoCreditUrl: z.string().url().optional(),
  role: z.string().optional(),
  bio: z.string().optional(),
  website: z.string().url().optional(),
  links: z.array(z.object({
    label: z.string(),
    url: z.string().url(),
  })).optional(),
});

const events = defineCollection({
  loader: glob({ pattern: "**/*.md", base: "./src/content/events" }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    date: z.coerce.date().optional(),
    endDate: z.coerce.date().optional(),
    location: z.string(),
    type: z.enum(["conference", "workshop", "webinar", "meetup"]),
    featured: z.boolean().default(false),
    registrationUrl: z.string().url().optional(),
    admission: z.string().optional(),
    eyebrow: z.string().optional(),
    deck: z.string().optional(),
    ogImage: z.string().optional(),
    time: z.string().optional(),
    timezone: z.string().default("Europe/Brussels"),
    timeNote: z.string().optional(),
    about: z.string().optional(),
    aboutPull: z.string().optional(),
    aboutCoda: z.array(z.object({
      label: z.string(),
      text: z.string(),
    })).optional(),
    questions: z.array(z.object({
      label: z.string(),
      text: z.string(),
    })).optional(),
    speakers: z.array(personSchema).optional(),
    panelists: z.array(personSchema).optional(),
    moderators: z.array(personSchema).optional(),
    organizers: z.array(personSchema.extend({ organizerRole: z.enum(["lead", "co"]) })).optional(),
    talks: z.array(z.object({
      time: z.string().optional(),
      speaker: z.string(),
      title: z.string(),
      abstract: z.string(),
      panel: z.array(z.string()).optional(),
    })).optional(),
    programme: z.array(z.object({
      time: z.string().optional(),
      label: z.string().optional(),
      talk: z.string().optional(),
    })).optional(),
    sessionFormat: z.object({ talk: z.number(), discussion: z.number() }).optional(),
    attendance: z.array(z.object({
      group: z.string(),
      note: z.string(),
    })).optional(),
    recordingNote: z.string().optional(),
  }),
});

const resources = defineCollection({
  loader: glob({ pattern: "**/*.md", base: "./src/content/resources" }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    type: z.enum(["tutorial", "paper", "software", "dataset", "slides", "video", "other"]),
    author: z.string().optional(),
    url: z.url({ protocol: /^https?$/ }).optional(),
    tags: z.array(z.string()).optional(),
    date: z.coerce.date().optional(),
  }),
});

export const collections = { news, events, resources };
