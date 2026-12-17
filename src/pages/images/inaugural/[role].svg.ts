import type { APIRoute, GetStaticPaths } from "astro";
import makeBadge from "../../../../members/art/badges.cjs";

export const getStaticPaths: GetStaticPaths = () =>
  ["lead", "co", "moderator", "speaker", "panelist"].map((role) => ({ params: { role } }));

// These are role emblems for the historical programme. They contain no personal certificate data.
export const GET: APIRoute = ({ params }) => {
  const svg = makeBadge("first", params.role, 2026, "seal")
    .replace("Verify the associated record at TMM.", "Role listed in the 2026 inaugural programme.");
  return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
};
