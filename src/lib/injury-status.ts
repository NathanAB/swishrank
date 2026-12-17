// Shared NBA injury status display helpers used by SSR pages (/today/, /injury-report/, FixtureTile, InjuryTable)
// and progressive client refresh (src/scripts/live-slate.ts) so badges, tones, and limits never drift.
export type InjuryBadgeTone = "danger" | "warning" | "positive";

const DEFAULT_INJURY_LIMIT = 12;

export function formatClock(published: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(published);
  if (!m) return published;
  const h = Number(m[4]);
  const ap = h >= 12 ? "PM" : "AM";
  const hh = h % 12 || 12;
  return `${hh}:${m[5]} ${ap} ET`;
}

export function statusTone(status: string): InjuryBadgeTone {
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

export function featuredInjuryCount(injuries: readonly { winSwingPct: number }[]): number {
  return Math.min(
    DEFAULT_INJURY_LIMIT,
    Math.max(Math.min(6, injuries.length), injuries.filter((x) => x.winSwingPct >= 1.5).length),
  );
}

export function injurySummary(
  list: readonly { name: string; team: string; status: string; winSwingPct: number }[],
): string {
  return list.map((i) => `${i.name} (${i.team}, ${i.status}, −${i.winSwingPct.toFixed(1)}%)`).join(" · ");
}
