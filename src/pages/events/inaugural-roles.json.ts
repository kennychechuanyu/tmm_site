import type { APIRoute } from "astro";
import { inauguralProgramme } from "../../data/inaugural";

export const GET: APIRoute = async () => Response.json(await inauguralProgramme());
