// Client-side engine for /players/compare/: loads /players/compare.json, syncs selected players with ?p=,
// renders the interactive multi-player SVG career curve with hover crosshair, updates the side-by-side
// stat breakdown table, and wires Copy Link + Save PNG exports.
import { resolveCompared, searchComparePlayers, type CompareDataset, type ComparePlayer } from "../lib/player-compare.ts";
import { track } from "./analytics.ts";
import { copyWithFlash, exportSvgCard } from "./share-card.ts";

const PALETTE = ["#ff6b1a", "#3987e5", "#4cc38a", "#e06c9f"] as const;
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
  const metricBtns = [...root.querySelectorAll<HTMLButtonElement>("[data-cmp-metric] button[data-value]")];
  const rangeBtns = [...root.querySelectorAll<HTMLButtonElement>("[data-cmp-range] button[data-value]")];
  const presetBtns = [...root.querySelectorAll<HTMLButtonElement>("[data-cmp-preset]")];
  const copyBtn = root.querySelector<HTMLButtonElement>("[data-cmp-copy]")!;
  const pngBtn = root.querySelector<HTMLButtonElement>("[data-cmp-png]")!;

  let data: CompareDataset | null = null;
  let selected: ComparePlayer[] = [];
  let metric: "total" | "v" = "total";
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
    if (metric !== "total") params.set("m", metric);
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
    // Career: start at the earliest sample of any selected player
    const firsts = selected.flatMap((p) => (p.pts.length ? [p.pts[0][0]] : []));
    return { from: firsts.length ? Math.min(...firsts) : 0, to };
  }

  function renderChips() {
    const frag = document.createDocumentFragment();
    selected.forEach((p, idx) => {
      const chip = document.createElement("span");
      chip.className = "chip";
      const dot = document.createElement("i");
      dot.className = "dot";
      dot.style.background = colorFor(idx);
      const link = document.createElement("a");
      link.href = p.link;
      link.textContent = p.name;
      const meta = document.createElement("span");
      meta.className = "cmeta num";
      meta.textContent = p.rank ? `#${p.rank}` : p.teamShort || "Career";
      const rm = document.createElement("button");
      rm.type = "button";
      rm.className = "crm";
      rm.setAttribute("aria-label", `Remove ${p.name}`);
      rm.textContent = "×";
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
    const spanX = Math.max(1, to - from);

    // Collect visible series per player
    const seriesList = selected.map((p, idx) => {
      const pts: { i: number; val: number }[] = [];
      for (const [i, v, t] of p.pts) {
        if (i < from || i > to) continue;
        const val = metric === "total" ? t : v;
        if (val !== null) pts.push({ i, val });
      }
      return { player: p, color: colorFor(idx), pts, byDay: new Map(pts.map((x) => [x.i, x.val])) };
    });

    const allVals = seriesList.flatMap((s) => s.pts.map((pt) => pt.val));
    if (!allVals.length) {
      chartBox.replaceChildren();
      const empty = document.createElement("p");
      empty.className = "empty";
      empty.textContent = "No rated samples in this date range. Try switching to Career or Rating per 48.";
      chartBox.append(empty);
      return;
    }

    const rawMin = Math.min(...allVals);
    const rawMax = Math.max(...allVals);
    const padVal = Math.max(10, Math.round((rawMax - rawMin) * 0.1));
    const lo = Math.floor((rawMin - padVal) / 10) * 10;
    const hi = Math.ceil((rawMax + padVal) / 10) * 10;
    const spanY = Math.max(1, hi - lo);

    const W = 960;
    const H = 360;
    const padL = 46;
    const padR = 18;
    const padT = 16;
    const padB = 28;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const xOf = (i: number) => padL + ((i - from) / spanX) * plotW;
    const yOf = (val: number) => padT + (1 - (val - lo) / spanY) * plotH;

    const tickStep = spanY > 180 ? 50 : spanY > 90 ? 25 : 20;
    const yTicks: number[] = [];
    for (let t = Math.ceil(lo / tickStep) * tickStep; t <= hi; t += tickStep) yTicks.push(t);

    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
    svg.setAttribute("class", "cmp-svg");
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

    // Horizontal gridlines & labels
    for (const t of yTicks) {
      const y = yOf(t);
      addSvg("line", { x1: padL, y1: y.toFixed(1), x2: W - padR, y2: y.toFixed(1), stroke: t === 0 ? "#444444" : "#2a2a2a", "stroke-width": 1 });
      addSvg("text", { x: padL - 8, y: (y + 4).toFixed(1), fill: "#999999", "font-size": 11, "text-anchor": "end" }, fmtVal(t));
    }

    // Season dividers & x-axis labels
    const visSeasons = data.seasons.filter((s) => s.to >= from && s.from <= to);
    const step = Math.max(1, Math.ceil(visSeasons.length / 8));
    visSeasons.forEach((s, idx) => {
      const i = Math.max(from, s.from);
      const x = xOf(i);
      if (i > from) {
        addSvg("line", { x1: x.toFixed(1), y1: padT, x2: x.toFixed(1), y2: H - padB, stroke: "#242424", "stroke-width": 1, "stroke-dasharray": "2 4" });
      }
      if (idx % step === 0 || idx === visSeasons.length - 1) {
        addSvg("text", { x: Math.min(W - padR - 20, Math.max(padL + 18, x)).toFixed(1), y: H - 6, fill: "#999999", "font-size": 11, "text-anchor": "middle" }, s.label);
      }
    });

    // Player lines (split across long gaps > 10 samples)
    for (const s of seriesList) {
      let seg: string[] = [];
      const flush = () => {
        if (seg.length >= 2) {
          addSvg("polyline", { points: seg.join(" "), fill: "none", stroke: s.color, "stroke-width": 2.4, "stroke-linejoin": "round", "stroke-linecap": "round" });
        }
        seg = [];
      };
      let prevI = -999;
      for (const pt of s.pts) {
        if (pt.i - prevI > 10) flush();
        seg.push(`${xOf(pt.i).toFixed(1)},${yOf(pt.val).toFixed(1)}`);
        prevI = pt.i;
      }
      flush();
      const last = s.pts.at(-1);
      if (last) {
        addSvg("circle", { cx: xOf(last.i).toFixed(1), cy: yOf(last.val).toFixed(1), r: 4, fill: s.color, stroke: "#191919", "stroke-width": 1.5 });
      }
    }

    // Hover crosshair + dots
    const cross = addSvg("line", { x1: padL, y1: padT, x2: padL, y2: H - padB, stroke: "#f5f5f5", "stroke-opacity": 0.35, "stroke-width": 1, visibility: "hidden" });
    const dots = seriesList.map((s) =>
      addSvg("circle", { cx: 0, cy: 0, r: 4.5, fill: s.color, stroke: "#0c0c0c", "stroke-width": 1.5, visibility: "hidden" }),
    );

    const onMove = (e: PointerEvent) => {
      const rect = svg.getBoundingClientRect();
      const rx = ((e.clientX - rect.left) / Math.max(1, rect.width)) * W;
      const frac = Math.min(1, Math.max(0, (rx - padL) / plotW));
      const dayIdx = Math.round(from + frac * spanX);
      const x = xOf(dayIdx);
      cross.setAttribute("x1", x.toFixed(1));
      cross.setAttribute("x2", x.toFixed(1));
      cross.setAttribute("visibility", "visible");

      const lines: HTMLElement[] = [];
      const hd = document.createElement("span");
      hd.className = "who";
      hd.textContent = fmtDate(data!.days[dayIdx] ?? "");
      lines.push(hd);

      seriesList.forEach((s, idx) => {
        const val = s.byDay.get(dayIdx);
        if (val !== undefined) {
          dots[idx].setAttribute("cx", x.toFixed(1));
          dots[idx].setAttribute("cy", yOf(val).toFixed(1));
          dots[idx].setAttribute("visibility", "visible");
          const row = document.createElement("span");
          row.className = "part";
          const sw = document.createElement("i");
          sw.style.background = s.color;
          const num = document.createElement("strong");
          num.textContent = fmtVal(val);
          const nm = document.createElement("b");
          nm.textContent = s.player.name;
          row.append(sw, num, nm);
          lines.push(row);
        } else {
          dots[idx].setAttribute("visibility", "hidden");
        }
      });

      tipEl.replaceChildren(...lines);
      tipEl.hidden = lines.length <= 1;
      const boxRect = chartBox.getBoundingClientRect();
      const leftPx = Math.min(Math.max(8, e.clientX - boxRect.left + 14), Math.max(8, boxRect.width - tipEl.offsetWidth - 8));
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
      { label: "Current rank", values: selected.map((p) => p.rank), format: (p) => (p.rank ? `#${p.rank} of ${p.of}` : "Unranked"), lowerBetter: true },
      { label: "Value a game (VORP)", values: selected.map((p) => p.total), format: (p) => fmtVal(p.total) },
      { label: "Rating per 48", values: selected.map((p) => p.value), format: (p) => fmtSigned(p.value) },
      { label: "Box score part", values: selected.map((p) => p.box), format: (p) => fmtSigned(p.box) },
      { label: "Plus-minus part", values: selected.map((p) => p.onCourt), format: (p) => fmtSigned(p.onCourt) },
      { label: "Team results part", values: selected.map((p) => p.games), format: (p) => fmtSigned(p.games) },
      { label: "Career high (value/g)", values: selected.map((p) => p.peakTotal), format: (p) => (p.peakTotal !== null ? `${fmtVal(p.peakTotal)}${p.peakTotalDay ? ` · ${fmtDate(p.peakTotalDay)}` : ""}` : "—") },
      { label: "Career high (per 48)", values: selected.map((p) => p.peakValue), format: (p) => (p.peakValue !== null ? `${fmtSigned(p.peakValue)}${p.peakDay ? ` · ${fmtDate(p.peakDay)}` : ""}` : "—") },
      { label: "Expected minutes", values: selected.map((p) => p.minutes), format: (p) => (p.minutes !== null ? `${p.minutes} min` : "—") },
      { label: "Team drop without him", values: selected.map((p) => p.teamDrop), format: (p) => (p.teamDrop !== null ? `${fmtSigned(p.teamDrop)} Elo` : "—") },
    ];

    const table = document.createElement("table");
    table.className = "ruled cmp-tbl";
    const thead = document.createElement("thead");
    const hr = document.createElement("tr");
    const th0 = document.createElement("th");
    th0.scope = "col";
    th0.textContent = "Metric";
    hr.append(th0);
    selected.forEach((p, idx) => {
      const th = document.createElement("th");
      th.scope = "col";
      th.className = "r";
      const wrap = document.createElement("span");
      wrap.className = "pcol";
      const dot = document.createElement("i");
      dot.className = "dot";
      dot.style.background = colorFor(idx);
      const a = document.createElement("a");
      a.href = p.link;
      a.textContent = p.name;
      wrap.append(dot, a);
      th.append(wrap);
      hr.append(th);
    });
    thead.append(hr);

    const tbody = document.createElement("tbody");
    for (const r of rows) {
      const valid = r.values.filter((v): v is number => v !== null);
      const best = valid.length >= 2 ? (r.lowerBetter ? Math.min(...valid) : Math.max(...valid)) : null;
      const tr = document.createElement("tr");
      const th = document.createElement("th");
      th.scope = "row";
      th.textContent = r.label;
      tr.append(th);
      selected.forEach((p, idx) => {
        const td = document.createElement("td");
        td.className = "r num";
        td.textContent = r.format(p);
        if (best !== null && r.values[idx] === best) td.classList.add("best");
        tr.append(td);
      });
      tbody.append(tr);
    }
    table.append(thead, tbody);
    tableEl.replaceChildren(table);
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
      const p = document.createElement("p");
      p.className = "mempty";
      p.textContent = `No player matches “${q}”.`;
      menuEl.replaceChildren(p);
      menuEl.hidden = false;
      return;
    }
    const frag = document.createDocumentFragment();
    for (const h of hits) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "mhit";
      const left = document.createElement("span");
      left.className = "mleft";
      const dot = document.createElement("i");
      dot.className = "dot";
      dot.style.background = h.tint;
      const nm = document.createElement("span");
      nm.textContent = h.name;
      left.append(dot, nm);
      if (h.teamShort) {
        const tm = document.createElement("span");
        tm.className = "msub";
        tm.textContent = h.teamShort;
        left.append(tm);
      }
      const right = document.createElement("span");
      right.className = "msub num";
      right.textContent = h.rank ? `#${h.rank} · ${h.total}` : h.peakTotal !== null ? `Peak ${h.peakTotal}` : "Career";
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
      const first = menuEl.querySelector<HTMLButtonElement>("button.mhit");
      if (first) {
        e.preventDefault();
        first.click();
      }
    }
  });
  document.addEventListener("click", (e) => {
    if (!menuEl.contains(e.target as Node) && e.target !== input) menuEl.hidden = true;
  });

  for (const b of metricBtns) {
    b.addEventListener("click", () => {
      metric = b.dataset.value === "v" ? "v" : "total";
      for (const o of metricBtns) o.setAttribute("aria-pressed", String(o === b));
      syncUrl(false);
      renderChart();
    });
  }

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

  copyBtn.addEventListener("click", () => {
    copyWithFlash(copyBtn, location.href, "Link copied", "player_compare");
  });

  pngBtn.addEventListener("click", () => {
    const svg = chartBox.querySelector<SVGSVGElement>("svg[data-cmp-svg]");
    if (!svg || !selected.length) return;
    exportSvgCard({
      svg,
      title: selected.map((p) => p.name).join(" vs "),
      subtitle: `${metric === "total" ? "Value a game over replacement" : "Rating per 48 minutes"} · ${range === "season" ? "This season" : range === "3y" ? "Last 3 seasons" : "Career (2015–2027)"}`,
      legend: selected.map((p, idx) => ({
        label: `${p.name}${p.rank ? ` (#${p.rank})` : ""}`,
        color: colorFor(idx),
      })),
      filename: `swishrank-compare-${selected.map((p) => p.name.split(" ").at(-1)?.toLowerCase() ?? p.id).join("-vs-")}.png`,
      source: "player_compare",
    });
  });

  function applyFromUrl() {
    if (!data) return;
    const params = new URLSearchParams(location.search);
    const raw = (params.get("p") ?? "").split(",").filter(Boolean);
    const m = params.get("m");
    const r = params.get("r");
    metric = m === "v" ? "v" : "total";
    range = r === "season" ? "season" : r === "3y" ? "3y" : "career";
    for (const o of metricBtns) o.setAttribute("aria-pressed", String(o.dataset.value === metric));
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
