import type { APIRoute, GetStaticPaths } from "astro";
import { inauguralProgramme } from "../../../data/inaugural";
import makeBadge from "../../../../members/art/badges.cjs";

export const getStaticPaths: GetStaticPaths = async () => {
  const { entries, title, date } = await inauguralProgramme();
  const marks = new Set<string>();
  for (const entry of Object.values(entries)) {
    const roles = Object.keys(entry);
    for (const role of roles) marks.add(role);
    marks.add(roles.join("-"));
  }
  return [...marks].map((role) => ({ params: { role }, props: { title, year: date.getUTCFullYear() } }));
};

// These are role emblems for the historical programme. They contain no personal certificate data.
export const GET: APIRoute = ({ params, props }) => {
  const svg = makeBadge("first", params.role!.split("-"), props.year, "plate", props.title, "programme");
  return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
};
