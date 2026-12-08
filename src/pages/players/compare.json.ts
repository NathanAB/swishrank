// Compact dataset for the interactive NBA Player Comparison tool (/players/compare/): every ranked or
// historical player since 2015–16 with his daily/weekly rating-per-48 and value-a-game trajectory.
import type { APIRoute } from "astro";
import { compareDataset } from "../../lib/season.ts";

export const GET: APIRoute = () =>
  new Response(JSON.stringify(compareDataset()), {
    headers: { "Content-Type": "application/json" },
  });
