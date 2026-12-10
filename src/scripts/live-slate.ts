// Progressive live refresh for /injury-report/ and /today/ when Cloudflare Worker KV has a newer
// 30-minute NBA injury report than the morning static HTML build.
import { createEl, DS_CLASS } from "../design-system/client.ts";
import type { TodayApiPayload } from "../lib/today-payload.ts";

function formatClock(published: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(published);
  if (!m) return published;
  const h = Number(m[4]);
  const ap = h >= 12 ? "PM" : "AM";
  const hh = h % 12 || 12;
  return `${hh}:${m[5]} ${ap} ET`;
}

function statusTone(status: string): "danger" | "warning" | "positive" {
  return status === "Out" || status === "Doubtful" ? "danger" : status === "Questionable" ? "warning" : "positive";
}

export async function refreshLiveInjuries(opts: {
  tbodySelector: string;
  metaSelector?: string;
  builtReport: string;
  onRefresh?: () => void;
}) {
  const tbody = document.querySelector<HTMLElement>(opts.tbodySelector);
  if (!tbody) return;
  try {
    const res = await fetch("/api/today.json", { cache: "no-cache" });
    if (!res.ok) return;
    const data = (await res.json()) as TodayApiPayload;
    if (!data.latestInjuryReportET || data.latestInjuryReportET <= opts.builtReport || !data.injuries.length) return;

    const meta = opts.metaSelector ? document.querySelector<HTMLElement>(opts.metaSelector) : null;
    if (meta) meta.textContent = `Updated ${formatClock(data.latestInjuryReportET)}`;

    const featured = Math.min(12, Math.max(Math.min(6, data.injuries.length), data.injuries.filter((x) => x.winSwingPct >= 1.5).length));
    const frag = document.createDocumentFragment();
    data.injuries.forEach((inj, i) => {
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

      const gamePath = new URL(inj.gameUrl).pathname;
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
    opts.onRefresh?.();
  } catch {
    // Keep static HTML silently if offline or endpoint unavailable.
  }
}
