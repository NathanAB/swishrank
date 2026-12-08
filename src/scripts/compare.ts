// Client-side engine for /players/compare/: loads /players/compare.json, syncs selected players with ?p=,
// renders the interactive multi-player SVG career curve with hover crosshair, updates the side-by-side
// stat breakdown table, and wires Copy Link + Save PNG exports.
import { createColorDot, createEl, createTipRow, DS_CLASS, DS_TOKENS } from "../design-system/client.ts";
import { monthShort } from "../lib/format.ts";
import {
  resolveCompared,
  searchComparePlayers,
  type CompareDataset,
  type ComparePlayer,
} from "../lib/player-compare.ts";
import { indexPositions, nearestIndex, plotLineRuns } from "../lib/player-plot.ts";
import { track } from "./analytics.ts";
import { sharePage } from "./share-card.ts";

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
      const meta = createEl(
        "span",
        `${DS_CLASS.chipMeta} ${DS_CLASS.num}`,
        p.rank ? `#${p.rank}` : p.teamShort || "Former",
      );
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
    input.placeholder =
      selected.length >= MAX_PLAYERS ? `Maximum ${MAX_PLAYERS} players selected` : "Add a player to compare…";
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
      chartBox.replaceChildren(
        createEl("p", DS_CLASS.empty, "No rating data in this date range. Try switching to Career."),
      );
      return;
    }

    const rawMin = Math.min(...allVals);
    const rawMax = Math.max(...allVals);
    const padVal = Math.max(10, Math.round((rawMax - rawMin) * 0.1));
    const lo = Math.floor((rawMin - padVal) / 10) * 10;
    const hi = Math.ceil((rawMax + padVal) / 10) * 10;
    const spanY = Math.max(1, hi - lo);

    const narrow = (chartBox.clientWidth || window.innerWidth) < 520;
    const W = narrow ? 520 : 960;
    const H = narrow ? 280 : 360;
    const padL = narrow ? 42 : 50;
    const padR = 16;
    const padT = 16;
    const padB = narrow ? 28 : 30;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const tickFs = narrow ? 13 : 12;

    const xAt = (pos: number) => padL + ((pos - uFrom) / uSpan) * plotW;
    const xOf = (i: number) => xAt(u[i] ?? uFrom);
    const yOf = (val: number) => padT + (1 - (val - lo) / spanY) * plotH;

    const tickStep = spanY > 180 ? 50 : spanY > 90 ? 25 : 20;
    const yTicks: number[] = [];
    for (let t = Math.ceil(lo / tickStep) * tickStep; t <= hi; t += tickStep) yTicks.push(t);

    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("data-cmp-svg", "");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", `Comparison chart of ${selected.map((p) => p.name).join(" vs ")}`);

    const addSvg = (tag: string, attrs: Record<string, string | number>, text?: string) => {
      const node = document.createElementNS(ns, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
      if (text !== undefined) node.textContent = text;
      svg.append(node);
      return node;
    };

    const visSeasons = data.seasons.filter((s) => s.to >= from && s.from <= to);
    if (visSeasons.length > 1) {
      visSeasons.forEach((s, idx) => {
        if (idx % 2 !== 1) return;
        const u0 = Math.max(uFrom, u[s.from] ?? uFrom);
        const u1 = idx + 1 < visSeasons.length ? Math.min(uTo, u[visSeasons[idx + 1].from] ?? uTo) : uTo;
        const x0 = xAt(u0);
        const w = xAt(u1) - x0;
        if (w > 0) {
          addSvg("rect", {
            class: "season",
            x: x0.toFixed(1),
            y: padT,
            width: w.toFixed(1),
            height: plotH,
          });
        }
      });
    }

    for (const t of yTicks) {
      const y = yOf(t);
      addSvg("line", {
        x1: padL,
        y1: y.toFixed(1),
        x2: W - padR,
        y2: y.toFixed(1),
        stroke: t === 0 ? DS_TOKENS.color.vizAxis : DS_TOKENS.color.vizGrid,
        "stroke-width": 1,
      });
      addSvg(
        "text",
        {
          x: padL - 10,
          y: (y + 4).toFixed(1),
          fill: DS_TOKENS.color.textMuted,
          "font-family": DS_TOKENS.font.body,
          "font-size": tickFs,
          "text-anchor": "end",
        },
        fmtVal(t),
      );
    }

    if (visSeasons.length > 1) {
      let lastX = -Infinity;
      for (const s of visSeasons) {
        const xi = xAt(Math.max(uFrom, u[s.from] ?? uFrom));
        if (xi < W - padR - 24 && xi - lastX >= 28) {
          lastX = xi;
          addSvg("line", {
            class: "tick",
            x1: xi.toFixed(1),
            x2: xi.toFixed(1),
            y1: H - padB,
            y2: H - padB + 4,
          });
          addSvg(
            "text",
            {
              x: (xi + 2).toFixed(1),
              y: H - 6,
              fill: DS_TOKENS.color.textMuted,
              "font-family": DS_TOKENS.font.body,
              "font-size": tickFs,
            },
            `’${s.label.slice(2, 4)}`,
          );
        }
      }
    } else {
      let lastMonth = "";
      let lastX = -Infinity;
      for (let i = from; i <= to; i++) {
        const month = data.days[i].slice(0, 7);
        if (month === lastMonth) continue;
        lastMonth = month;
        const xi = xOf(i);
        if (xi < W - padR - 20 && xi - lastX >= 36) {
          lastX = xi;
          addSvg(
            "text",
            {
              x: xi.toFixed(1),
              y: H - 6,
              fill: DS_TOKENS.color.textMuted,
              "font-family": DS_TOKENS.font.body,
              "font-size": tickFs,
              "text-anchor": i === from ? "start" : "middle",
            },
            monthShort(month),
          );
        }
      }
    }

    for (const s of seriesList) {
      const runs = plotLineRuns(
        s.pts.map((pt) => ({
          x: xOf(pt.i),
          y: yOf(pt.val),
          at: u[pt.i] ?? uFrom,
          out: pt.out,
        })),
      );
      for (const run of runs) {
        addSvg("path", {
          ...(run.dotted ? { class: "gap" } : {}),
          d: `M${run.pts.map((q) => q.map((n) => n.toFixed(1)).join(",")).join("L")}`,
          fill: "none",
          stroke: s.color,
          "stroke-width": 2.4,
          "stroke-linejoin": "round",
          "stroke-linecap": "round",
        });
      }
      const last = s.pts.at(-1);
      if (last) {
        addSvg("circle", {
          cx: xOf(last.i).toFixed(1),
          cy: yOf(last.val).toFixed(1),
          r: 4,
          fill: s.color,
          stroke: DS_TOKENS.color.bgSurface,
          "stroke-width": 1.5,
        });
      }
    }

    const cross = addSvg("line", {
      x1: padL,
      y1: padT,
      x2: padL,
      y2: H - padB,
      stroke: DS_TOKENS.color.textPrimary,
      "stroke-opacity": 0.35,
      "stroke-width": 1,
      visibility: "hidden",
    });
    const dots = seriesList.map((s) =>
      addSvg("circle", {
        cx: 0,
        cy: 0,
        r: 4.5,
        fill: s.color,
        stroke: DS_TOKENS.color.bgGround,
        "stroke-width": 1.5,
        visibility: "hidden",
      }),
    );

    const uSlice = u.slice(from, to + 1);
    const onMove = (e: PointerEvent) => {
      const rect = svg.getBoundingClientRect();
      const rx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * W;
      const frac = Math.min(1, Math.max(0, (rx - padL) / plotW));
      const dayIdx = from + nearestIndex(uSlice, uFrom + frac * uSpan);
      const x = xOf(dayIdx);
      cross.setAttribute("x1", x.toFixed(1));
      cross.setAttribute("x2", x.toFixed(1));
      cross.setAttribute("visibility", "visible");

      const lines: HTMLElement[] = [createEl("span", DS_CLASS.tipWho, fmtDate(data!.days[dayIdx] ?? ""))];

      seriesList.forEach((s, idx) => {
        const hit = s.byDay.get(dayIdx);
        if (hit !== undefined) {
          dots[idx].setAttribute("cx", x.toFixed(1));
          dots[idx].setAttribute("cy", yOf(hit.val).toFixed(1));
          dots[idx].setAttribute("visibility", "visible");
          lines.push(createTipRow(fmtVal(hit.val), hit.out ? `${s.player.name} · Out` : s.player.name, s.color));
        } else {
          dots[idx].setAttribute("visibility", "hidden");
        }
      });

      tipEl.replaceChildren(...lines);
      tipEl.hidden = lines.length <= 1;
      const boxRect = chartBox.getBoundingClientRect();
      const leftPx = Math.min(
        Math.max(8, e.clientX - boxRect.left + 14),
        Math.max(8, boxRect.width - tipEl.offsetWidth - 8),
      );
      const topPx = Math.max(8, Math.min(boxRect.height - tipEl.offsetHeight - 8, e.clientY - boxRect.top - 12));
      tipEl.style.transform = `translate(${Math.round(leftPx)}px, ${Math.round(topPx)}px)`;
    };

    const onLeave = () => {
      cross.setAttribute("visibility", "hidden");
      for (const d of dots) d.setAttribute("visibility", "hidden");
      tipEl.hidden = true;
    };

    svg.addEventListener("pointermove", onMove);
    svg.addEventListener("pointerleave", onLeave);
    chartBox.replaceChildren(svg, tipEl);
  }

  function renderTable() {
    type RowDef = {
      label: string;
      values: (number | null)[];
      format: (p: ComparePlayer) => string;
      lowerBetter?: boolean;
    };
    const rows: RowDef[] = [
      {
        label: "Rank",
        values: selected.map((p) => p.rank),
        format: (p) => (p.rank ? `#${p.rank} of ${p.of}` : "Unranked"),
        lowerBetter: true,
      },
      { label: "Rating", values: selected.map((p) => p.total), format: (p) => fmtVal(p.total) },
      { label: "Minutes baseline", values: selected.map((p) => p.base), format: (p) => fmtVal(p.base) },
      { label: "Box-score rating", values: selected.map((p) => p.box), format: (p) => fmtSigned(p.box) },
      { label: "Plus-minus rating", values: selected.map((p) => p.onCourt), format: (p) => fmtSigned(p.onCourt) },
      { label: "Team results", values: selected.map((p) => p.games), format: (p) => fmtSigned(p.games) },
      {
        label: "Career high",
        values: selected.map((p) => p.peakTotal),
        format: (p) =>
          p.peakTotal !== null ? `${fmtVal(p.peakTotal)}${p.peakTotalDay ? ` · ${fmtDate(p.peakTotalDay)}` : ""}` : "—",
      },
      {
        label: "Min / game",
        values: selected.map((p) => p.minutes),
        format: (p) => (p.minutes !== null ? `${p.minutes} min` : "—"),
      },
      {
        label: "Team impact",
        values: selected.map((p) => p.teamDrop),
        format: (p) => (p.teamDrop !== null ? `${fmtSigned(p.teamDrop)} rating pts` : "—"),
      },
    ];

    const wrap = createEl("div", "ds-table-wrap");
    const table = createEl("table", "ds-table");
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
        h.rank ? `#${h.rank} · ${h.total} rtg` : h.peakTotal !== null ? `Peak ${h.peakTotal} rtg` : "Former",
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
