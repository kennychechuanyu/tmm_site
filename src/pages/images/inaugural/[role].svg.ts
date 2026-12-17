import type { APIRoute, GetStaticPaths } from "astro";
import { getEntry } from "astro:content";
import makeBadge from "../../../../members/art/badges.cjs";

export const getStaticPaths: GetStaticPaths = () =>
  ["lead", "co", "moderator", "speaker", "panelist"].map((role) => ({ params: { role } }));

// These are role emblems for the historical programme. They contain no personal certificate data.
export const GET: APIRoute = async ({ params }) => {
  const event = await getEntry("events", "interpretability-panel");
  if (!event?.data.date) throw new Error("Missing inaugural programme.");
  const svg = makeBadge("first", params.role, event.data.date.getUTCFullYear(), "plate", event.data.title, "programme");
  return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
};
