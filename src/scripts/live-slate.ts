// Progressive live refresh for /injury-report/ and /today/ when Cloudflare Worker KV has a newer
// 30-minute NBA injury report than the morning static HTML build.
import { createEl, DS_CLASS } from "../design-system/client.ts";
import type { TodayApiPayload } from "../lib/today-payload.ts";

const DEFAULT_INJURY_LIMIT = 12;

export function formatClock(published: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(published);
  if (!m) return published;
  const h = Number(m[4]);
  const ap = h >= 12 ? "PM" : "AM";
  const hh = h % 12 || 12;
  return `${hh}:${m[5]} ${ap} ET`;
}

export function statusTone(status: string): "danger" | "warning" | "positive" {
  return status === "Out" || status === "Doubtful" ? "danger" : status === "Questionable" ? "warning" : "positive";
}

export function shortStatus(status: string): string {
  return status === "Questionable" ? "Q" : status === "Doubtful" ? "D" : status === "Probable" ? "P" : "Out";
}

export function shortName(full: string): string {
  const parts = full.trim().split(/\s+/);
  if (parts.length < 2) return full;
  const suffix = /^(Jr\.|Sr\.|II|III|IV|V)$/i.test(parts.at(-1)!) ? parts.pop() : null;
  const last = parts.at(-1)!;
  return suffix ? `${last} ${suffix}` : last;
}

export function safePathname(url: string): string {
  if (url.startsWith("/")) return url;
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

export function featuredInjuryCount(injuries: readonly { winSwingPct: number }[]): number {
  return Math.min(
    DEFAULT_INJURY_LIMIT,
    Math.max(Math.min(6, injuries.length), injuries.filter((x) => x.winSwingPct >= 1.5).length),
  );
}

export function shouldApplyLivePayload(
  data: Pick<TodayApiPayload, "day" | "latestInjuryReportET">,
  builtDay: string,
  builtReport: string,
): boolean {
  if (!builtDay || !data.day || data.day !== builtDay) return false;
  if (!data.latestInjuryReportET) return false;
  if (builtReport && data.latestInjuryReportET <= builtReport) return false;
  return true;
}

export interface GameTileState {
  awayPct: string;
  homePct: string;
  awayFav: boolean;
  homeFav: boolean;
  gridTemplateColumns: string;
  keyInjuries: TodayApiPayload["injuries"];
  leadInjury: TodayApiPayload["injuries"][number] | null;
  extraInjuries: number;
  injurySummary: string;
}

export function gameTileState(
  game: TodayApiPayload["games"][number],
  injuries: readonly TodayApiPayload["injuries"][number][],
): GameTileState {
  const homeFav = game.home.winProb >= 0.5;
  const gamePath = safePathname(game.url);
  const keyInjuries = injuries.filter((inj) => safePathname(inj.gameUrl) === gamePath && inj.winSwingPct >= 2);
  const leadInjury = keyInjuries[0] ?? null;
  return {
    awayPct: `${Math.round(game.away.winProb * 100)}%`,
    homePct: `${Math.round(game.home.winProb * 100)}%`,
    awayFav: !homeFav,
    homeFav,
    gridTemplateColumns: `minmax(max-content, ${(game.away.winProb * 100).toFixed(2)}fr) minmax(max-content, ${(game.home.winProb * 100).toFixed(2)}fr)`,
    keyInjuries,
    leadInjury,
    extraInjuries: Math.max(0, keyInjuries.length - 1),
    injurySummary: keyInjuries.map((i) => `${i.name} (${i.team}, ${i.status}, −${i.winSwingPct.toFixed(1)}%)`).join(" · "),
  };
}

export interface RefreshLiveOptions {
  tbodySelector: string;
  builtDay: string;
  builtReport: string;
  metaPanelSelector?: string;
  metaSelector?: string;
  /** Selectors shown when injuries.length > 0 and hidden when injuries.length === 0. */
  populatedSelectors?: string[];
  /** Selectors shown when injuries.length === 0 and hidden when injuries.length > 0. */
  emptySelectors?: string[];
  /** When true, also update [data-game-id] game tiles (win probabilities, favorite, and lead injury). */
  updateGames?: boolean;
  onRefresh?: () => void;
}

function updateMeta(opts: RefreshLiveOptions, text: string): void {
  if (opts.metaPanelSelector) {
    const panel = document.querySelector<HTMLElement>(opts.metaPanelSelector);
    if (!panel) return;
    let meta = panel.querySelector<HTMLElement>(".ds-panel-meta");
    if (!meta) {
      const group = panel.querySelector<HTMLElement>(".ds-panel-title-group");
      if (!group) return;
      meta = createEl("p", "ds-panel-meta");
      group.append(meta);
    }
    meta.textContent = text;
    return;
  }
  if (opts.metaSelector) {
    const meta = document.querySelector<HTMLElement>(opts.metaSelector);
    if (meta) meta.textContent = text;
  }
}

function updateGameTiles(
  games: readonly TodayApiPayload["games"][number][],
  injuries: readonly TodayApiPayload["injuries"][number][],
): void {
  const byId = new Map(games.map((g) => [g.id, g]));
  for (const tile of document.querySelectorAll<HTMLElement>("[data-game-id]")) {
    const id = tile.dataset.gameId;
    if (!id) continue;
    const game = byId.get(id);
    if (!game) continue;

    const state = gameTileState(game, injuries);

    const awayTeam = tile.querySelector<HTMLElement>('.ds-tile-team[data-side="away"]');
    const homeTeam = tile.querySelector<HTMLElement>('.ds-tile-team[data-side="home"]');
    if (awayTeam) {
      if (state.awayFav) awayTeam.dataset.fav = "true";
      else delete awayTeam.dataset.fav;
    }
    if (homeTeam) {
      if (state.homeFav) homeTeam.dataset.fav = "true";
      else delete homeTeam.dataset.fav;
    }

    const bar = tile.querySelector<HTMLElement>(".ds-chance-bar");
    if (bar) {
      bar.style.gridTemplateColumns = state.gridTemplateColumns;
      const spans = bar.querySelectorAll<HTMLElement>(":scope > span");
      const awayBar = spans[0];
      const homeBar = spans[1];
      if (awayBar) {
        awayBar.textContent = state.awayPct;
        awayBar.classList.toggle("fav", state.awayFav);
      }
      if (homeBar) {
        homeBar.textContent = state.homePct;
        homeBar.classList.toggle("fav", state.homeFav);
      }
    }

    const footRow = tile.querySelector<HTMLElement>(".ds-tile-foot-row");
    if (footRow) {
      const existingNote = footRow.querySelector<HTMLElement>("[data-tile-note]");
      if (state.leadInjury) {
        const note = createEl("span", "ds-tile-foot-note");
        note.dataset.tileNote = "";
        note.title = state.injurySummary;
        note.append(createEl("span", "ds-tile-foot-team", state.leadInjury.team));
        const nameWrap = createEl("span", "ds-tile-foot-name");
        const display = shortName(state.leadInjury.name);
        if (state.leadInjury.link) {
          const a = createEl("a", "ds-link", display);
          a.dataset.variant = "subtle";
          a.href = state.leadInjury.link;
          nameWrap.append(a);
        } else {
          nameWrap.textContent = display;
        }
        note.append(nameWrap);
        const st = createEl("span", "ds-text", shortStatus(state.leadInjury.status));
        st.dataset.scale = "caption";
        st.dataset.tone = statusTone(state.leadInjury.status);
        st.dataset.weight = "medium";
        note.append(st);
        if (state.extraInjuries > 0) {
          note.append(createEl("span", "ds-tile-foot-more", `+${state.extraInjuries}`));
        }
        if (existingNote) existingNote.replaceWith(note);
        else footRow.append(note);
      } else if (tile.dataset.b2bText) {
        const note = createEl("span", "ds-tile-foot-note");
        note.dataset.tileNote = "";
        if (tile.dataset.b2bTitle) note.title = tile.dataset.b2bTitle;
        const nameWrap = createEl("span", "ds-tile-foot-name");
        const txt = createEl("span", "ds-text", tile.dataset.b2bText);
        txt.dataset.scale = "caption";
        txt.dataset.tone = "muted";
        nameWrap.append(txt);
        note.append(nameWrap);
        if (existingNote) existingNote.replaceWith(note);
        else footRow.append(note);
      } else {
        existingNote?.remove();
      }
    }
  }
}

export async function refreshLiveInjuries(opts: RefreshLiveOptions) {
  const tbody = document.querySelector<HTMLElement>(opts.tbodySelector);
  if (!tbody) return;
  try {
    const res = await fetch("/api/today.json", { cache: "no-cache" });
    if (!res.ok) return;
    const data = (await res.json()) as TodayApiPayload;
    if (!shouldApplyLivePayload(data, opts.builtDay, opts.builtReport) || !data.latestInjuryReportET) return;

    updateMeta(opts, `Updated ${formatClock(data.latestInjuryReportET)}`);

    const injuries = Array.isArray(data.injuries) ? data.injuries : [];
    if (opts.updateGames && Array.isArray(data.games)) {
      updateGameTiles(data.games, injuries);
    }
    const featured = featuredInjuryCount(injuries);
    const frag = document.createDocumentFragment();
    injuries.forEach((inj, i) => {
      const tr = createEl("tr");
      tr.dataset.liveRow = "";
      tr.dataset.status = inj.status;
      if (i >= featured) {
        tr.dataset.extra = "1";
        tr.hidden = true;
      }

      const th = createEl("th");
      th.scope = "row";
      const idWrap = createEl("span", "ds-team-id");
      const nameEl = createEl("span", "ds-team-id-name", inj.name);
      if (inj.link) {
        const a = createEl("a", "ds-link");
        a.dataset.variant = "subtle";
        a.href = inj.link;
        a.append(nameEl);
        idWrap.append(a);
      } else {
        idWrap.append(nameEl);
      }
      idWrap.append(createEl("span", "ds-team-id-meta", inj.teamShort));
      th.append(idWrap);

      const gamePath = safePathname(inj.gameUrl);
      const sub = createEl("span", "ds-team-id-sub ds-only-sm");
      const subA = createEl("a", "ds-link", inj.gameLabel);
      subA.dataset.variant = "muted";
      subA.href = gamePath;
      sub.append(subA);
      th.append(sub);

      const tdGame = createEl("td", "ds-hide-sm");
      const gameA = createEl("a", "ds-link", inj.gameLabel);
      gameA.dataset.variant = "subtle";
      gameA.href = gamePath;
      tdGame.append(gameA);

      const tdStatus = createEl("td");
      const badge = createEl("span", "ds-badge", inj.status);
      badge.dataset.tone = statusTone(inj.status);
      badge.dataset.variant = "subtle";
      tdStatus.append(badge);

      const tdImpact = createEl("td", `${DS_CLASS.alignRight} ${DS_CLASS.num} ${DS_CLASS.strong}`, `−${inj.winSwingPct.toFixed(1)}%`);
      tdImpact.title = `${inj.teamShort} win chance: ${Math.round(inj.teamWinProbIfIn * 100)}% playing · ${Math.round(inj.teamWinProbIfOut * 100)}% sitting`;

      tr.append(th, tdGame, tdStatus, tdImpact);
      frag.append(tr);
    });
    tbody.replaceChildren(frag);

    const hasInjuries = injuries.length > 0;
    for (const sel of opts.populatedSelectors ?? []) {
      for (const el of document.querySelectorAll<HTMLElement>(sel)) el.hidden = !hasInjuries;
    }
    for (const sel of opts.emptySelectors ?? []) {
      for (const el of document.querySelectorAll<HTMLElement>(sel)) el.hidden = hasInjuries;
    }

    opts.onRefresh?.();
  } catch {
    // Keep static HTML silently if offline or endpoint unavailable.
  }
}
