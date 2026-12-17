// Client-side engine for /players/compare/: loads /players/compare.json, syncs selected players with ?p=,
// renders the interactive multi-player SVG career curve with hover crosshair, updates the side-by-side
// stat breakdown table, and wires Copy Link + Save PNG exports.
import { createColorDot, createEl, DS_CLASS, DS_TOKENS, renderChartTip } from "../design-system/client.ts";
import {
  LC_VIEWBOX_W,
  multiSeasonTicks,
  seasonDateTicks,
  type LineChartBand,
  type LineChartSeries,
} from "../design-system/line-chart.ts";
import { renderLineChart } from "../design-system/line-chart-client.ts";
import { resolveCompared, searchComparePlayers, type CompareDataset, type ComparePlayer } from "../lib/player-compare.ts";
import { fitAxis, indexPositions, nearestIndex, plotLineRuns } from "../lib/player-plot.ts";
import { track } from "./analytics.ts";
import { sharePage } from "./share-card.ts";
import { placeTip } from "./tip.ts";

const PALETTE = DS_TOKENS.color.vizSeries;
const MAX_PLAYERS = 4;

const root = document.querySelector<HTMLElement>("[data-compare]");
if (root) {
  const src = root.dataset.src ?? "/players/compare.json";
  const chipsEl = root.querySelector<HTMLElement>("[data-cmp-chips]")!;
  const input = root.querySelector<HTMLInputElement>("[data-cmp-input]")!;
  const menuEl = root.querySelector<HTMLElement>("[data-cmp-menu]")!;
  const chartBox = root.querySelector<HTMLElement>("[data-cmp-chart]")!;
  const tipEl = root.querySelector<HTMLElement>("[data-cmp-tip]")!;
  const tableEl = root.querySelector<HTMLElement>("[data-cmp-table]")!;
  const rangeBtns = [...root.querySelectorAll<HTMLButtonElement>("[data-cmp-range] button[data-value]")];
  const presetBtns = [...root.querySelectorAll<HTMLButtonElement>("[data-cmp-preset]")];
  const shareBtn = root.querySelector<HTMLButtonElement>("[data-cmp-share]");

  let data: CompareDataset | null = null;
  let selected: ComparePlayer[] = [];
  let range: "season" | "3y" | "career" = "career";

  const fmtDate = (iso: string) => {
    const [y, m, d] = iso.split("-").map(Number);
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${months[(m || 1) - 1]} ${d}, ${y}`;
  };
  const fmtSigned = (n: number | null) => (n === null ? "—" : n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0");
  const fmtVal = (n: number | null) => (n === null ? "—" : n < 0 ? `−${Math.abs(n)}` : String(n));

  function colorFor(idx: number): string {
    return PALETTE[idx % PALETTE.length];
  }

  function syncUrl(push = false) {
    const params = new URLSearchParams();
    if (selected.length) params.set("p", selected.map((p) => p.slug).join(","));
    if (range !== "career") params.set("r", range);
    const qs = params.toString();
    const next = `${location.pathname}${qs ? `?${qs}` : ""}`;
    if (push) history.pushState(null, "", next);
    else history.replaceState(null, "", next);
    if (selected.length >= 2) {
      document.title = `${selected.map((p) => p.name).join(" vs ")} · Compare NBA players · SwishRank`;
    }
  }

  function rangeBounds(): { from: number; to: number } {
    if (!data || !data.days.length) return { from: 0, to: 0 };
    const to = data.days.length - 1;
    if (range === "season") {
      const cur = data.seasons.at(-1);
      return { from: cur ? cur.from : 0, to };
    }
    if (range === "3y") {
      const s = data.seasons[Math.max(0, data.seasons.length - 3)];
      return { from: s ? s.from : 0, to };
    }
    const firsts = selected.flatMap((p) => (p.pts.length ? [p.pts[0][0]] : []));
    return { from: firsts.length ? Math.min(...firsts) : 0, to };
  }

  function renderChips() {
    const frag = document.createDocumentFragment();
    selected.forEach((p, idx) => {
      const chip = createEl("span", DS_CLASS.chip);
      const dot = createColorDot(colorFor(idx));
      const link = createEl("a", undefined, p.name);
      link.href = p.link;
      const meta = createEl("span", `${DS_CLASS.chipMeta} ${DS_CLASS.num}`, p.rank ? `#${p.rank}` : p.teamShort || "Former");
      const rm = createEl("button", DS_CLASS.chipRemove, "×");
      rm.type = "button";
      rm.setAttribute("aria-label", `Remove ${p.name}`);
      rm.disabled = selected.length <= 1;
      rm.addEventListener("click", () => {
        if (selected.length <= 1) return;
        selected = selected.filter((x) => x.id !== p.id);
        syncUrl(true);
        renderAll();
      });
      chip.append(dot, link, meta, rm);
      frag.append(chip);
    });
    chipsEl.replaceChildren(frag);
    input.disabled = selected.length >= MAX_PLAYERS;
    input.placeholder = selected.length >= MAX_PLAYERS ? `Maximum ${MAX_PLAYERS} players selected` : "Add a player to compare…";
  }

  function renderChart() {
    if (!data) return;
    const { from, to } = rangeBounds();
    const u = indexPositions(data.days, data.seasons);
    const uFrom = u[from] ?? 0;
    const uTo = u[to] ?? uFrom;
    const uSpan = Math.max(1, uTo - uFrom);

    const seriesList = selected.map((p, idx) => {
      const pts: { i: number; val: number; out: boolean }[] = [];
      for (const [i, val, out] of p.pts) {
        if (i < from || i > to) continue;
        pts.push({ i, val, out: Boolean(out) });
      }
      return {
        player: p,
        color: colorFor(idx),
        pts,
        byDay: new Map(pts.map((x) => [x.i, x])),
      };
    });

    const allVals = seriesList.flatMap((s) => s.pts.map((pt) => pt.val));
    if (!allVals.length) {
      chartBox.replaceChildren(createEl("p", DS_CLASS.empty, "No rating data in this date range. Try switching to Career."), tipEl);
      return;
    }

    const axis = fitAxis(Math.min(...allVals), Math.max(...allVals));
    const spanY = Math.max(1, axis.hi - axis.lo);
    const H = 320;
    const plotPxW = Math.max(240, (chartBox.clientWidth || window.innerWidth) - 48);

    const xPctAt = (pos: number) => ((pos - uFrom) / uSpan) * 100;
    const xPctOf = (i: number) => xPctAt(u[i] ?? uFrom);
    const yPctOf = (val: number) => (1 - (val - axis.lo) / spanY) * 100;
    const xSvg = (i: number) => (xPctOf(i) / 100) * LC_VIEWBOX_W;
    const ySvg = (val: number) => (yPctOf(val) / 100) * H;

    const visSeasons = data.seasons.filter((s) => s.to >= from && s.from <= to);
    const bands: LineChartBand[] = [];
    if (visSeasons.length > 1) {
      visSeasons.forEach((s, idx) => {
        if (idx % 2 !== 1) return;
        const u0 = Math.max(uFrom, u[s.from] ?? uFrom);
        const u1 = idx + 1 < visSeasons.length ? Math.min(uTo, u[visSeasons[idx + 1].from] ?? uTo) : uTo;
        const x0 = xPctAt(u0);
        const x1 = xPctAt(u1);
        if (x1 > x0) bands.push({ x0Pct: x0, x1Pct: x1, tone: "season" });
      });
    }

    const yTicks = axis.ticks.map((t) => ({
      y: ySvg(t),
      yPct: yPctOf(t),
      label: fmtVal(t),
      ref: t === 0,
    }));

    const xTicks =
      visSeasons.length > 1
        ? multiSeasonTicks(
            visSeasons.map((s) => ({
              label: s.label,
              xPct: xPctAt(Math.max(uFrom, u[s.from] ?? uFrom)),
            })),
            (32 / plotPxW) * 100,
          )
        : seasonDateTicks(data.days.slice(from, to + 1), 44 / plotPxW, u.slice(from, to + 1));

    const chartSeries: LineChartSeries[] = seriesList.map((s) => {
      const runs = plotLineRuns(
        s.pts.map((pt) => ({
          x: xSvg(pt.i),
          y: ySvg(pt.val),
          at: u[pt.i] ?? uFrom,
          out: pt.out,
        })),
      );
      const last = s.pts.at(-1);
      return {
        id: s.player.slug,
        name: s.player.name,
        tint: s.color,
        tier: "primary",
        runs: runs.map((r) => ({
          points: r.pts.map((q) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`).join(" "),
          dashed: r.dotted,
        })),
        endDot: last
          ? {
              xPct: xPctOf(last.i),
              yPct: yPctOf(last.val),
              hollow: last.out,
            }
          : undefined,
      };
    });

    const mounted = renderLineChart(
      chartBox,
      {
        ariaLabel: `Comparison chart of ${selected.map((p) => p.name).join(" vs ")}`,
        height: H,
        mobileHeight: 240,
        yLane: 44,
        yTicks,
        xTicks,
        bands,
        series: chartSeries,
      },
      tipEl,
    );

    const uSlice = u.slice(from, to + 1);
    const onMove = (e: PointerEvent) => {
      const rect = mounted.plot.getBoundingClientRect();
      const frac = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
      const dayIdx = from + nearestIndex(uSlice, uFrom + frac * uSpan);
      const xp = xPctOf(dayIdx);
      mounted.setCrosshair(xp);

      const hoverDots: { xPct: number; yPct: number; tint: string; hollow?: boolean }[] = [];
      const rows: { value: string; label: string; fill: string; val: number }[] = [];
      for (const s of seriesList) {
        const hit = s.byDay.get(dayIdx);
        if (hit !== undefined) {
          hoverDots.push({ xPct: xp, yPct: yPctOf(hit.val), tint: s.color, hollow: hit.out });
          rows.push({
            value: fmtVal(hit.val),
            label: hit.out ? `${s.player.name} · Out` : s.player.name,
            fill: s.color,
            val: hit.val,
          });
        }
      }
      mounted.setHoverDots(hoverDots);
      if (!rows.length) {
        tipEl.hidden = true;
        return;
      }
      rows.sort((a, b) => b.val - a.val);
      renderChartTip(tipEl, fmtDate(data!.days[dayIdx] ?? ""), rows);
      tipEl.hidden = false;
      placeTip({ tip: tipEl, area: mounted.root, at: e });
    };

    const onLeave = () => {
      mounted.setCrosshair(null);
      mounted.setHoverDots([]);
      tipEl.hidden = true;
    };

    mounted.plot.addEventListener("pointermove", onMove);
    mounted.plot.addEventListener("pointerdown", onMove);
    mounted.plot.addEventListener("pointerleave", (e) => {
      if (e.pointerType !== "touch") onLeave();
    });
    mounted.plot.addEventListener("pointercancel", onLeave);
  }

  function renderTable() {
    type RowDef = {
      label: string;
      values: (number | null)[];
      format: (p: ComparePlayer) => string;
      lowerBetter?: boolean;
    };
    const rows: RowDef[] = [
      { label: "Rank", values: selected.map((p) => p.rank), format: (p) => (p.rank ? `#${p.rank} of ${p.of}` : "Unranked"), lowerBetter: true },
      { label: "Total Rating", values: selected.map((p) => p.total), format: (p) => fmtVal(p.total) },
      { label: "Box score", values: selected.map((p) => p.box), format: (p) => fmtVal(p.box) },
      { label: "Presence", values: selected.map((p) => p.presence), format: (p) => fmtSigned(p.presence) },
      { label: "Career high", values: selected.map((p) => p.peakTotal), format: (p) => (p.peakTotal !== null ? `${fmtVal(p.peakTotal)}${p.peakTotalDay ? ` · ${fmtDate(p.peakTotalDay)}` : ""}` : "—") },
      { label: "Min / game", values: selected.map((p) => p.minutes), format: (p) => (p.minutes !== null ? `${p.minutes} min` : "—") },
      { label: "Team impact", values: selected.map((p) => p.teamDrop), format: (p) => (p.teamDrop !== null ? `${fmtSigned(p.teamDrop)} rating pts` : "—") },
    ];

    const wrap = createEl("div", "ds-table-wrap");
    const table = createEl("table", "ds-table");
    table.dataset.layout = "compare";
    const thead = createEl("thead");
    const hr = createEl("tr");
    const th0 = createEl("th", undefined, "Stat");
    th0.scope = "col";
    hr.append(th0);
    selected.forEach((p, idx) => {
      const th = createEl("th", DS_CLASS.alignRight);
      th.scope = "col";
      const idWrap = createEl("span", "ds-team-id");
      const dot = createColorDot(colorFor(idx));
      const a = createEl("a", "ds-link", p.name);
      a.dataset.variant = "subtle";
      a.href = p.link;
      idWrap.append(dot, a);
      th.append(idWrap);
      hr.append(th);
    });
    thead.append(hr);

    const tbody = createEl("tbody");
    for (const r of rows) {
      const valid = r.values.filter((v): v is number => v !== null);
      const best = valid.length >= 2 ? (r.lowerBetter ? Math.min(...valid) : Math.max(...valid)) : null;
      const tr = createEl("tr");
      const th = createEl("th", undefined, r.label);
      th.scope = "row";
      tr.append(th);
      selected.forEach((p, idx) => {
        const isBest = best !== null && r.values[idx] === best;
        const td = createEl("td", `${DS_CLASS.alignRight} ${DS_CLASS.num}${isBest ? " ds-val" : ""}`, r.format(p));
        if (isBest) td.dataset.tone = "accent";
        tr.append(td);
      });
      tbody.append(tr);
    }
    table.append(thead, tbody);
    wrap.append(table);
    tableEl.replaceChildren(wrap);
  }

  function renderAll() {
    renderChips();
    renderChart();
    renderTable();
  }

  function renderMenu() {
    if (!data || selected.length >= MAX_PLAYERS) {
      menuEl.hidden = true;
      return;
    }
    const q = input.value.trim();
    if (!q) {
      menuEl.hidden = true;
      return;
    }
    const hits = searchComparePlayers(data.players, q, new Set(selected.map((p) => p.id)), 8);
    if (!hits.length) {
      menuEl.replaceChildren(createEl("p", DS_CLASS.menuEmpty, `No player matches “${q}”.`));
      menuEl.hidden = false;
      return;
    }
    const frag = document.createDocumentFragment();
    for (const h of hits) {
      const btn = createEl("button", DS_CLASS.menuHit);
      btn.type = "button";
      const left = createEl("span", DS_CLASS.menuLeft);
      left.append(createEl("span", undefined, h.name));
      if (h.teamShort) left.append(createEl("span", DS_CLASS.menuSub, h.teamShort));
      const right = createEl(
        "span",
        `${DS_CLASS.menuSub} ${DS_CLASS.num}`,
        h.rank ? `#${h.rank} · ${h.total} rating` : h.peakTotal !== null ? `Peak ${h.peakTotal} rating` : "Former",
      );
      btn.append(left, right);
      btn.addEventListener("click", () => {
        if (selected.length >= MAX_PLAYERS) return;
        selected = [...selected, h];
        input.value = "";
        menuEl.hidden = true;
        syncUrl(true);
        renderAll();
        track("player_compare", { players: selected.map((x) => x.slug) });
      });
      frag.append(btn);
    }
    menuEl.replaceChildren(frag);
    menuEl.hidden = false;
  }

  input.addEventListener("input", renderMenu);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      menuEl.hidden = true;
      input.blur();
    } else if (e.key === "Enter") {
      const first = menuEl.querySelector<HTMLButtonElement>(`button.${DS_CLASS.menuHit}`);
      if (first) {
        e.preventDefault();
        first.click();
      }
    }
  });
  document.addEventListener("click", (e) => {
    if (!menuEl.contains(e.target as Node) && e.target !== input) menuEl.hidden = true;
  });

  for (const b of rangeBtns) {
    b.addEventListener("click", () => {
      const v = b.dataset.value;
      range = v === "season" ? "season" : v === "3y" ? "3y" : "career";
      for (const o of rangeBtns) o.setAttribute("aria-pressed", String(o === b));
      syncUrl(false);
      renderChart();
    });
  }

  for (const b of presetBtns) {
    b.addEventListener("click", () => {
      if (!data) return;
      const slugs = (b.dataset.cmpPreset ?? "").split(",").filter(Boolean);
      selected = resolveCompared(data, slugs, MAX_PLAYERS);
      syncUrl(true);
      renderAll();
      track("player_compare", { preset: b.textContent?.trim(), players: selected.map((x) => x.slug) });
    });
  }

  shareBtn?.addEventListener("click", () => {
    sharePage(shareBtn, {
      title: selected.length >= 2 ? `${selected.map((p) => p.name).join(" vs ")} · SwishRank` : document.title,
      source: "player_compare",
    });
  });

  function applyFromUrl() {
    if (!data) return;
    const params = new URLSearchParams(location.search);
    const raw = (params.get("p") ?? "").split(",").filter(Boolean);
    const r = params.get("r");
    range = r === "season" ? "season" : r === "3y" ? "3y" : "career";
    for (const o of rangeBtns) o.setAttribute("aria-pressed", String(o.dataset.value === range));
    selected = resolveCompared(data, raw, MAX_PLAYERS);
    renderAll();
  }

  addEventListener("popstate", applyFromUrl);

  fetch(src)
    .then((res) => (res.ok ? (res.json() as Promise<CompareDataset>) : null))
    .then((loaded) => {
      if (!loaded) return;
      data = loaded;
      applyFromUrl();
    })
    .catch(() => {});
}
