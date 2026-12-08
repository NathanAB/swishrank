// The site-wide quick-jump index (teams, players, upcoming games) fetched lazily when the reader opens Search.
import type { APIRoute } from "astro";
import { searchIndex } from "../lib/season.ts";

export const GET: APIRoute = () =>
  new Response(JSON.stringify(searchIndex()), {
    headers: { "Content-Type": "application/json" },
  });
