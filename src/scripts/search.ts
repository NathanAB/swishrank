// Site-wide quick-jump search dialog (src/components/SearchModal.astro): lazy-fetches /search.json on first open,
// filters teams, upcoming games and players with searchItems() (src/lib/player-directory.ts), and supports full
// keyboard navigation (/, Cmd/Ctrl+K, ArrowUp/Down, Enter, Escape).
import { createBadge, createEl, DS_CLASS } from "../design-system/client.ts";
import { searchItems, type SearchIndex } from "../lib/player-directory.ts";
import { track } from "./analytics.ts";

const dialog = document.querySelector<HTMLDialogElement>(
  "[data-search-dialog]",
);
const triggers = [
  ...document.querySelectorAll<HTMLButtonElement>("[data-search-open]"),
];

if (dialog && triggers.length) {
  const input = dialog.querySelector<HTMLInputElement>("[data-search-input]")!;
  const results = dialog.querySelector<HTMLElement>("[data-search-results]")!;
  const closeBtn = dialog.querySelector<HTMLButtonElement>(
    "[data-search-close]",
  );
  const src = dialog.dataset.src ?? "/search.json";

  let index: SearchIndex | null = null;
  let loading: Promise<SearchIndex | null> | null = null;
  let active = 0;

  function load(): Promise<SearchIndex | null> {
    if (index) return Promise.resolve(index);
    return (loading ??= fetch(src)
      .then((res) => (res.ok ? (res.json() as Promise<SearchIndex>) : null))
      .then((data) => (index = data))
      .catch(() => null));
  }

  function links() {
    return [...results.querySelectorAll<HTMLAnchorElement>("a[data-hit]")];
  }

  function highlight(next: number) {
    const items = links();
    if (!items.length) return;
    active = ((next % items.length) + items.length) % items.length;
    items.forEach((a, i) => {
      const on = i === active;
      a.classList.toggle("on", on);
      if (on) a.scrollIntoView({ block: "nearest" });
    });
  }

  function render() {
    if (!index) {
      results.replaceChildren(createEl("p", DS_CLASS.empty, "Loading…"));
      return;
    }
    const q = input.value;
    const hits = searchItems(index, q);
    const groups: HTMLElement[] = [];

    if (hits.pages.length) {
      const sec = createEl("div", DS_CLASS.searchGroup);
      sec.append(createEl("p", DS_CLASS.searchHead, "Pages"));
      for (const p of hits.pages) {
        const a = createEl("a", DS_CLASS.searchHit);
        a.href = p.u;
        a.dataset.hit = "page";
        const left = createEl("span", DS_CLASS.searchLeft);
        left.append(createEl("span", DS_CLASS.searchName, p.n));
        a.append(left, createEl("span", DS_CLASS.searchRight, p.d));
        sec.append(a);
      }
      groups.push(sec);
    }

    if (hits.teams.length) {
      const sec = createEl("div", DS_CLASS.searchGroup);
      sec.append(
        createEl("p", DS_CLASS.searchHead, q.trim() ? "Teams" : "Top teams"),
      );
      for (const t of hits.teams) {
        const a = createEl("a", DS_CLASS.searchHit);
        a.href = t.u;
        a.dataset.hit = "team";
        const left = createEl("span", DS_CLASS.searchLeft);
        left.append(createEl("span", DS_CLASS.searchName, t.n));
        const right = createEl(
          "span",
          `${DS_CLASS.searchRight} ${DS_CLASS.num}`,
          `#${t.k} · ${t.r} rtg`,
        );
        a.append(left, right);
        sec.append(a);
      }
      groups.push(sec);
    }

    if (hits.games.length) {
      const sec = createEl("div", DS_CLASS.searchGroup);
      sec.append(createEl("p", DS_CLASS.searchHead, "Coming up"));
      for (const g of hits.games) {
        const a = createEl("a", DS_CLASS.searchHit);
        a.href = g.u;
        a.dataset.hit = "game";
        const left = createEl("span", DS_CLASS.searchLeft);
        left.append(
          createEl("span", DS_CLASS.searchName, g.l),
          createEl("span", DS_CLASS.searchSub, g.d),
        );
        a.append(
          left,
          createEl("span", `${DS_CLASS.searchRight} ${DS_CLASS.num}`, g.p),
        );
        sec.append(a);
      }
      groups.push(sec);
    }

    if (hits.players.length) {
      const sec = createEl("div", DS_CLASS.searchGroup);
      sec.append(
        createEl(
          "p",
          DS_CLASS.searchHead,
          q.trim() ? "Players" : "Top players",
        ),
      );
      for (const p of hits.players) {
        const a = createEl("a", DS_CLASS.searchHit);
        a.href = p.u;
        a.dataset.hit = "player";
        const left = createEl("span", DS_CLASS.searchLeft);
        left.append(createEl("span", DS_CLASS.searchName, p.n));
        if (p.s) left.append(createEl("span", DS_CLASS.searchSub, p.s));
        if (p.o) left.append(createBadge("Out", "danger"));
        const meta =
          p.k !== null && p.v !== null ? `#${p.k} · ${p.v} rtg` : "Past player";
        a.append(
          left,
          createEl("span", `${DS_CLASS.searchRight} ${DS_CLASS.num}`, meta),
        );
        sec.append(a);
      }
      groups.push(sec);
    }

    if (!groups.length) {
      results.replaceChildren(
        createEl(
          "p",
          DS_CLASS.empty,
          `No teams, games or players match “${q.trim()}”.`,
        ),
      );
      return;
    }
    results.replaceChildren(...groups);
    active = 0;
    highlight(0);
  }

  function recordSelect(target: HTMLAnchorElement, method: "click" | "enter") {
    track("search_select", {
      kind: target.dataset.hit || "unknown",
      target: target.getAttribute("href"),
      queried: Boolean(input.value.trim()),
      method,
    });
  }

  async function open(trigger: "button" | "shortcut") {
    if (!dialog) return;
    if (!dialog.open) {
      dialog.showModal();
      track("search_open", { trigger });
    }
    input.value = "";
    input.focus();
    render();
    await load();
    render();
  }

  for (const btn of triggers)
    btn.addEventListener("click", () => open("button"));
  closeBtn?.addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog) dialog.close();
  });
  results.addEventListener("click", (e) => {
    const target = (e.target as HTMLElement | null)?.closest<HTMLAnchorElement>(
      "a[data-hit]",
    );
    if (target) recordSelect(target, "click");
  });
  input.addEventListener("input", render);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      highlight(active + 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      highlight(active - 1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      dialog.close();
    } else if (e.key === "Enter") {
      const target = links()[active];
      if (target) {
        e.preventDefault();
        recordSelect(target, "enter");
        location.href = target.href;
      }
    }
  });

  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (dialog.open) dialog.close();
      else open("shortcut");
      return;
    }
    if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || dialog.open)
      return;
    const t = e.target;
    if (
      t instanceof HTMLElement &&
      (t.isContentEditable ||
        ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))
    )
      return;
    e.preventDefault();
    open("shortcut");
  });
}
