// The players page's interactions (src/pages/players/index.astro). The page arrives drawn for today over the newest
// season; once it has loaded, this fetches the table behind it and draws any other day or range with the same
// functions the build used (lib/player-chart.ts). Pointing across the plot shows that day everywhere: the header,
// the top five's lines and labels, the strip's run and the Top 10, whose rows slide to their new places. A click
// holds the day, and leaving the plot returns to the held day, today until one is held. A strip block holds the
// last day of its run. With the chart focused, the left and right arrows step a sample.
import {
  axisLabels,
  dayView,
  DEFAULT_RANGE,
  frame,
  greyLines,
  gridLines,
  nearest,
  parseChartData,
  RANGES,
  runsAtTop,
  strip,
  tickLabels,
  type ChartData,
  type Frame,
  type Range,
  type Run,
} from "../lib/player-chart.ts";

const root = document.querySelector<HTMLElement>("[data-players]");
if (root?.dataset.src) {
  fetch(root.dataset.src)
    .then((res) => (res.ok ? res.json() : null))
    .then((raw: unknown) => {
      const d = parseChartData(raw);
      if (d) start(root, d);
    })
    .catch(() => {
      // Without the table the page stays as the build drew it.
    });
}

const isRange = (v: string | undefined): v is Range =>
  RANGES.some((r) => r === v);

function start(root: HTMLElement, d: ChartData) {
  const $ = <T extends Element = HTMLElement>(sel: string) => {
    const el = root.querySelector<T>(sel);
    if (!el) throw new Error(`players page: no ${sel}`);
    return el;
  };
  const top = $("[data-top]"),
    date = $("[data-date]"),
    name = $("[data-name]"),
    team = $("[data-team-name]"),
    leadOut = $("[data-lead-out]"),
    back = $("[data-back]");
  const figures = [...root.querySelectorAll<HTMLElement>("[data-figure]")];
  const area = $("[data-chart-area]"),
    plot = $("[data-plot-area]"),
    ticks = $("[data-ticks]"),
    grid = $<SVGGElement>("[data-grid]");
  const bg = $<SVGGElement>("[data-bg]"),
    front = $<SVGGElement>("[data-front]"),
    day = $("[data-day]"),
    marks = $("[data-marks]");
  const stripEl = $("[data-strip]"),
    axis = $("[data-axis]"),
    board = $("[data-board]"),
    boardDate = $("[data-board-card] .ds-panel-meta");
  const switches = [
    ...root.querySelectorAll<HTMLButtonElement>("[data-range] button"),
  ];
  const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const last = d.days.length - 1;
  const rows = () => [...board.querySelectorAll<HTMLElement>(":scope > li")];

  let f: Frame = frame(d, DEFAULT_RANGE);
  let runs: Run[] = runsAtTop(d, f.from, f.to);
  let held = last;
  let shown = last;
  let lines = front.innerHTML;

  function show(i: number) {
    if (i === shown) return;
    shown = i;
    const v = dayView(d, f, runs, i);
    date.textContent = v.date;
    name.textContent = v.lead.name;
    if (v.lead.link) name.setAttribute("href", v.lead.link);
    else name.removeAttribute("href");
    team.textContent = v.lead.team;
    leadOut.hidden = !v.lead.out;
    top.style.setProperty("--tint", v.lead.tint);
    figures.forEach((el, k) => (el.textContent = v.figures[k]?.value ?? ""));
    const onLatest = i === last;
    back.toggleAttribute("data-concealed", onLatest);
    back.inert = onLatest;
    // Most days keep the day before's top five, whose lines are then the same markup: it is not parsed again.
    if (v.lines !== lines) front.innerHTML = lines = v.lines;
    marks.innerHTML = v.marks;
    day.style.left = v.at;
    for (const b of stripEl.querySelectorAll<HTMLElement>("[data-run]"))
      b.classList.toggle("on", Number(b.dataset.run) === v.run);
    boardDate.textContent = v.date;

    // The Top 10: each row moves from where it was to its new place, and a row new to the list fades in.
    const was = new Map(
      rows().map((li) => [li.dataset.p, li.getBoundingClientRect().top]),
    );
    const have = new Map(rows().map((li) => [li.dataset.p, li]));
    for (const row of v.board) {
      const li = have.get(String(row.id)) ?? document.createElement("li");
      have.delete(String(row.id));
      li.dataset.p = String(row.id);
      li.classList.toggle("out", row.out);
      li.style.setProperty("--tint", row.tint);
      li.innerHTML = row.row;
      board.append(li);
    }
    for (const li of have.values()) li.remove();
    if (reduced) return;
    for (const li of rows()) {
      const before = was.get(li.dataset.p);
      if (before === undefined)
        li.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
      else {
        const dy = before - li.getBoundingClientRect().top;
        if (dy)
          li.animate(
            [{ transform: `translateY(${dy}px)` }, { transform: "none" }],
            { duration: 240, easing: "cubic-bezier(.2,.7,.2,1)" },
          );
      }
    }
  }

  function draw(range: Range) {
    f = frame(d, range);
    runs = runsAtTop(d, f.from, f.to);
    ticks.innerHTML = tickLabels(f);
    grid.innerHTML = gridLines(d, f);
    bg.innerHTML = greyLines(d, f);
    stripEl.innerHTML = strip(d, f, runs);
    axis.innerHTML = axisLabels(d, f);
    for (const b of switches)
      b.setAttribute("aria-pressed", String(b.dataset.value === range));
    if (held < f.from) held = last;
    shown = -1;
    show(held);
  }

  const sampleAt = (e: MouseEvent) => {
    const r = plot.getBoundingClientRect();
    return nearest(
      f,
      (Math.min(Math.max(e.clientX, r.left), r.right) - r.left) / r.width,
    );
  };
  plot.addEventListener("pointermove", (e) => show(sampleAt(e)));
  plot.addEventListener("pointerleave", () => show(held));
  plot.addEventListener("click", (e) => show((held = sampleAt(e))));
  stripEl.addEventListener("click", (e) => {
    const b =
      e.target instanceof Element
        ? e.target.closest<HTMLElement>("[data-run]")
        : null;
    const run = b ? runs[Number(b.dataset.run)] : undefined;
    if (run) show((held = run.to));
  });
  back.addEventListener("click", () => show((held = last)));
  area.addEventListener("keydown", (e) => {
    const step = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    if (!step) return;
    e.preventDefault();
    show((held = Math.min(f.to, Math.max(f.from, held + step))));
  });
  for (const b of switches) {
    b.addEventListener("click", () => {
      if (isRange(b.dataset.value)) draw(b.dataset.value);
    });
  }
}

// Every ranked player directory: instant search, team filter, hide-out toggle and column sorting.
const dirRoot = document.querySelector<HTMLElement>("[data-dir]");
if (dirRoot) {
  const tools = dirRoot.querySelector<HTMLElement>("[data-dir-tools]");
  const query = dirRoot.querySelector<HTMLInputElement>("[data-dir-query]");
  const teamSelect =
    dirRoot.querySelector<HTMLSelectElement>("[data-dir-team]");
  const hideOutBtn = dirRoot.querySelector<HTMLButtonElement>(
    "[data-dir-hide-out]",
  );
  const countEl = dirRoot.querySelector<HTMLElement>("[data-dir-count]");
  const emptyEl = dirRoot.querySelector<HTMLElement>("[data-dir-empty]");
  const tbody = dirRoot.querySelector<HTMLTableSectionElement>(
    "[data-dir-table] tbody",
  );
  const sortBtns = [
    ...dirRoot.querySelectorAll<HTMLButtonElement>("button[data-dsort]"),
  ];
  const rows = [
    ...dirRoot.querySelectorAll<HTMLTableRowElement>("tr[data-drow]"),
  ];

  if (tools && query && teamSelect && hideOutBtn && tbody) {
    tools.hidden = false;
    const norm = (s: string) =>
      s
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .trim();
    const haystacks = new Map(
      rows.map((r) => [
        r,
        norm(
          `${r.dataset.name ?? ""} ${r.dataset.teamShort ?? ""} ${r.dataset.team ?? ""}`,
        ),
      ]),
    );
    let sortKey = "total";
    let sortDir: "descending" | "ascending" = "descending";
    let hideOut = false;

    const metric = (r: HTMLTableRowElement, key: string): number | null => {
      const raw = r.dataset[key];
      return raw === undefined || raw === "" ? null : Number(raw);
    };

    function apply() {
      const q = norm(query!.value);
      const team = teamSelect!.value;
      const mult = sortDir === "descending" ? -1 : 1;
      const sorted = [...rows].sort((a, b) => {
        const av = metric(a, sortKey),
          bv = metric(b, sortKey);
        if (av === null && bv === null)
          return (metric(b, "total") ?? 0) - (metric(a, "total") ?? 0);
        if (av === null) return 1;
        if (bv === null) return -1;
        return (
          (av - bv) * mult ||
          (metric(b, "total") ?? 0) - (metric(a, "total") ?? 0)
        );
      });
      tbody!.append(...sorted);
      let shown = 0;
      const byRatingDesc = sortKey === "total" && sortDir === "descending";
      for (const r of sorted) {
        const match =
          (!q || (haystacks.get(r)?.includes(q) ?? false)) &&
          (!team || r.dataset.team === team) &&
          (!hideOut || r.dataset.out !== "1");
        r.hidden = !match;
        if (match) {
          shown++;
          const rk = r.querySelector("[data-drank]");
          if (rk)
            rk.textContent = byRatingDesc
              ? (r.dataset.trueRank ?? String(shown))
              : String(shown);
        }
      }
      const filtered = Boolean(q || team || hideOut);
      if (countEl) {
        countEl.textContent = filtered ? `${shown} shown` : "";
        countEl.hidden = !filtered;
      }
      if (emptyEl) emptyEl.hidden = shown > 0;
    }

    query.addEventListener("input", apply);
    teamSelect.addEventListener("change", apply);
    hideOutBtn.addEventListener("click", () => {
      hideOut = !hideOut;
      hideOutBtn.setAttribute("aria-pressed", String(hideOut));
      apply();
    });
    for (const btn of sortBtns) {
      btn.addEventListener("click", () => {
        const nextKey = btn.dataset.dsort ?? "total";
        if (nextKey === sortKey)
          sortDir = sortDir === "descending" ? "ascending" : "descending";
        else {
          sortKey = nextKey;
          sortDir = "descending";
        }
        for (const o of sortBtns) {
          if (o === btn) o.setAttribute("aria-sort", sortDir);
          else o.removeAttribute("aria-sort");
        }
        apply();
      });
    }
  }
}
