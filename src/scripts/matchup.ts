// Interactive "What if he plays?" lineup simulator on upcoming game pages (src/components/MatchupPreview.astro).
// Uses the exact recomputeMatchup() math from src/lib/matchup.ts to update the factor breakdown, expected minutes
// and the hero TeamBlock win chances in place whenever a reader toggles a player In or Out.
import { pct, signed } from "../lib/format.ts";
import { effectivePlays, recomputeMatchup, type MatchupSim, type Override } from "../lib/matchup.ts";

for (const root of document.querySelectorAll<HTMLElement>("[data-matchup-preview]")) {
  const raw = root.querySelector<HTMLScriptElement>("[data-matchup-sim]")?.textContent;
  if (!raw) continue;
  const sim = JSON.parse(raw) as MatchupSim;
  const baseline = recomputeMatchup(sim);
  const overrides: Record<number, Override> = {};

  const resetBtn = root.querySelector<HTMLButtonElement>("[data-sim-reset]");
  const simBadge = root.querySelector<HTMLElement>("[data-sim-badge]");
  const lineupsVal = root.querySelector<HTMLElement>('[data-factor="lineups"] [data-factor-val]');
  const lineupsFav = root.querySelector<HTMLElement>('[data-factor="lineups"] [data-factor-fav]');
  const totalVal = root.querySelector<HTMLElement>("[data-total-val]");
  const totalFav = root.querySelector<HTMLElement>("[data-total-fav]");
  const chanceSummary = root.querySelector<HTMLElement>("[data-chance-summary]");

  // Hero TeamBlocks at the top of the game page, if present.
  const blocks = document.querySelector<HTMLElement>("[data-sim-blocks]");
  const awayBlock = blocks?.querySelector<HTMLElement>('[data-sim-side="away"]');
  const homeBlock = blocks?.querySelector<HTMLElement>('[data-sim-side="home"]');
  const awayChance = awayBlock?.querySelector<HTMLElement>("[data-sim-chance]");
  const homeChance = homeBlock?.querySelector<HTMLElement>("[data-sim-chance]");

  // Reveal interactive controls now that script is active.
  for (const ctrl of root.querySelectorAll<HTMLElement>("[data-sim-controls]")) ctrl.hidden = false;

  const sideFav = (v: number) => {
    const r = Math.round(v);
    if (r === 0) return "Even";
    return r > 0 ? sim.home.short : sim.away.short;
  };
  const gapText = (v: number) => {
    const r = Math.round(v);
    return r === 0 ? "0" : `+${Math.abs(r)}`;
  };

  function render() {
    const res = recomputeMatchup(sim, overrides);
    const modified = Object.keys(overrides).length > 0;
    if (resetBtn) resetBtn.hidden = !modified;
    if (simBadge) {
      simBadge.hidden = !modified;
      if (modified) {
        const diff = Math.round((res.pHome - baseline.pHome) * 100);
        simBadge.textContent = diff === 0 ? "What-if · even" : `What-if · +${Math.abs(diff)}% ${diff > 0 ? sim.home.short : sim.away.short}`;
      }
    }

    if (lineupsVal) lineupsVal.textContent = gapText(res.lineupsEdge);
    if (lineupsFav) lineupsFav.textContent = sideFav(res.lineupsEdge);
    if (totalVal) totalVal.textContent = gapText(res.totalGap);
    if (totalFav) totalFav.textContent = sideFav(res.totalGap);
    if (chanceSummary) {
      const fav = res.pHome >= 0.5 ? `${sim.home.short} ${pct(res.pHome)}` : `${sim.away.short} ${pct(res.pAway)}`;
      chanceSummary.textContent = fav;
    }

    // Update hero TeamBlocks proportionally.
    if (blocks && awayBlock && homeBlock) {
      const n = Math.min(res.awayShare, res.homeShare);
      blocks.style.setProperty("--n", n.toFixed(3));
      awayBlock.style.setProperty("--w", res.awayShare.toFixed(3));
      homeBlock.style.setProperty("--w", res.homeShare.toFixed(3));
      if (awayChance) awayChance.textContent = pct(res.pAway);
      if (homeChance) homeChance.textContent = pct(res.pHome);
    }

    // Update every player row's expected minutes, bar width, play chance and toggle state.
    for (const which of ["away", "home"] as const) {
      const expectedMap = res.expected[which];
      for (const p of sim[which].players) {
        const row = root.querySelector<HTMLElement>(`[data-player-row="${p.id}"]`);
        if (!row) continue;
        const ov = overrides[p.id];
        const min = expectedMap.get(p.id) ?? 0;
        const minEl = row.querySelector<HTMLElement>("[data-exp-min]");
        const barEl = row.querySelector<HTMLElement>("[data-exp-bar]");
        const playsEl = row.querySelector<HTMLElement>("[data-play-prob]");
        if (minEl) minEl.textContent = `${Math.round(min)}m`;
        if (barEl) barEl.style.width = `${Math.min(100, (min / 42) * 100).toFixed(1)}%`;
        const eff = effectivePlays(p, ov);
        if (playsEl) playsEl.textContent = `${Math.round(eff * 100)}%`;
        row.classList.toggle("is-out", min < 0.5);
        row.classList.toggle("is-edited", ov !== undefined);
        for (const btn of row.querySelectorAll<HTMLButtonElement>("button[data-toggle]")) {
          btn.setAttribute("aria-pressed", String(btn.dataset.toggle === ov));
        }
      }
      const shiftEl = root.querySelector<HTMLElement>(`[data-side-shift="${which}"]`);
      if (shiftEl) {
        const s = Math.round(which === "home" ? res.homeShift : res.awayShift);
        shiftEl.textContent = s === 0 ? "0" : signed(s);
        shiftEl.classList.toggle("up", s > 0);
        shiftEl.classList.toggle("down", s < 0);
      }
    }
  }

  root.addEventListener("click", (e) => {
    const btn = e.target instanceof Element ? e.target.closest<HTMLButtonElement>("button[data-toggle]") : null;
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const kind = btn.dataset.toggle as Override;
    if (!Number.isFinite(id) || (kind !== "in" && kind !== "out")) return;
    if (overrides[id] === kind) delete overrides[id];
    else overrides[id] = kind;
    render();
  });

  resetBtn?.addEventListener("click", () => {
    for (const key of Object.keys(overrides)) delete overrides[Number(key)];
    render();
  });
}
