// The NBA's official injury report (docs/model-v4.md): the league publishes it as a PDF through the day, and the
// fetch reads it with pdftotext -layout. This module turns that text into entries, matches each name to an ESPN
// athlete id, and keeps, for each game, the latest report saved before its tip-off, in
// src/data/nba-reports/<season>.json. Only names, teams and statuses are kept: the report's reasons are the
// league's prose, and the repository is public.
import { TZ, addDays, dayKey, type Abbr, type Game, type SeasonData } from "./elo.ts";
import type { Athlete } from "./players.ts";

export const NBA_STATUSES = ["Out", "Doubtful", "Questionable", "Probable", "Available"] as const;
export type NbaStatus = (typeof NBA_STATUSES)[number];
const STATUS = new Set<string>(NBA_STATUSES);

/** One player on a report: his game's US Eastern day, his team, his name as the report gives it ("Last, First"), his status. */
export type NbaEntry = { date: string; team: Abbr; name: string; status: NbaStatus };
/** A team on a report for a game day, and whether it had submitted its part. */
export type NbaTeam = { date: string; team: Abbr; submitted: boolean };
/**
 * A report: when it says it was published, as a US Eastern "YYYY-MM-DDTHH:MM", or null when the text has no title,
 * every team it lists and every player entry.
 */
export type NbaReport = { published: string | null; teams: NbaTeam[]; entries: NbaEntry[] };

/** A name for matching: no accents, case, dots, apostrophes, hyphens or suffixes such as "Jr." and "III". */
export const normName = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[.'’]/g, "").replace(/-/g, " ")
    .split(/\s+/).filter((w) => w && !["jr", "sr", "ii", "iii", "iv", "v"].includes(w)).join(" ");

/** Every team's full name, and "LA Clippers"'s other spelling, to its abbreviation, as normName keys. */
export function teamNames(data: SeasonData): Map<string, Abbr> {
  const out = new Map<string, Abbr>();
  for (const [abbr, team] of Object.entries(data.teams)) out.set(normName(team.name), abbr);
  if (data.teams.LAC) for (const name of ["LA Clippers", "Los Angeles Clippers"]) out.set(normName(name), "LAC");
  return out;
}

const DATE = /^(\d\d)\/(\d\d)\/(\d{4})$/;
const TITLE = /Injury Report:\s*(\d\d)\/(\d\d)\/(\d\d)\s+(\d\d):(\d\d)\s*(AM|PM)/;
const NOT_A_NAME = /Injury|Illness|League|Protocol|Rest|Suspension|Personal|Health|Not With Team/;

/**
 * A report's text as pdftotext -layout gives it. Columns sit two or more spaces apart, and a game's date, matchup and
 * team are printed on its first line only, so each carries down to the lines after it. A player's line is the first
 * cell before the status cell shaped "Last, First"; lines without a status, such as a reason wrapped onto its own
 * line, are skipped. A team marked NOT YET SUBMITTED is listed and has no entries.
 */
export function parseReportText(text: string, teams: ReadonlyMap<string, Abbr>): NbaReport {
  const title = TITLE.exec(text);
  const published = title
    ? `20${title[3]}-${title[1]}-${title[2]}T${String((Number(title[4]) % 12) + (title[6] === "PM" ? 12 : 0)).padStart(2, "0")}:${title[5]}`
    : null;
  const listed = new Map<string, NbaTeam>();
  const entries: NbaEntry[] = [];
  let date = "", team = "";
  for (const line of text.split("\n")) {
    const cells = line.trim().split(/\s{2,}/).filter(Boolean);
    for (const c of cells) {
      const d = DATE.exec(c);
      // A new game day names its team again, so a team never carries over from the day before.
      if (d && `${d[3]}-${d[1]}-${d[2]}` !== date) { date = `${d[3]}-${d[1]}-${d[2]}`; team = ""; }
      const t = teams.get(normName(c));
      if (t && date) {
        team = t;
        if (!listed.has(`${date}|${t}`)) listed.set(`${date}|${t}`, { date, team: t, submitted: true });
      }
    }
    if (!date || !team) continue;
    if (/NOT YET SUBMITTED/.test(line)) { listed.get(`${date}|${team}`)!.submitted = false; continue; }
    const s = cells.findIndex((c) => STATUS.has(c));
    if (s < 0) continue;
    const name = cells.slice(0, s).find((c) => /^[^,]+,\s*[^,]+$/.test(c) && !teams.has(normName(c)) && !NOT_A_NAME.test(c));
    if (name) entries.push({ date, team, name: name.replace(/\s+/g, " "), status: cells[s] as NbaStatus });
  }
  return { published, teams: [...listed.values()], entries };
}

/** Legal first names (normalized) mapped to ESPN nicknames when their first initials differ. */
const FIRST_ALIASES: Readonly<Record<string, readonly string[]>> = {
  alfonso: ["trey"],
  anthony: ["cat"],
  carlton: ["bub"],
  corey: ["jae"],
  edrice: ["bam"],
  elhadji: ["tacko"],
  ezekiel: ["zeke"],
  guillermo: ["willy"],
  jesusemilore: ["semi"],
  kenneth: ["trey"],
  kevin: ["yogi"],
  malik: ["shake"],
  nahshon: ["bones"],
  olumiye: ["miye"],
  richard: ["trey"],
  temetrius: ["ja"],
  walter: ["edy"],
};

/**
 * A matcher for one team's players: "Last, First" to the one athlete whose name fits, trying the full name, then the
 * last name with the same first initial (or a known legal-name/nickname alias), then the first name with the last
 * name's first word; null when none or more than one fits. Requiring first-initial or alias agreement prevents an
 * injured player with zero games from hijacking a healthy teammate who shares his surname.
 */
export function nameMatcher(players: Iterable<readonly [Athlete, string]>): (name: string) => Athlete | null {
  const byName = new Map<string, Athlete[]>();
  for (const [a, n] of players) {
    const key = normName(n);
    const list = byName.get(key) ?? [];
    if (!list.includes(a)) list.push(a);
    byName.set(key, list);
  }
  const one = (found: [string, Athlete[]][]) => (found.length === 1 && found[0][1].length === 1 ? found[0][1][0] : null);
  return (name) => {
    const [last, first = ""] = name.split(/,\s*/);
    const full = byName.get(normName(`${first} ${last}`));
    if (full) return full.length === 1 ? full[0] : null;
    const rev = byName.get(normName(`${last} ${first}`));
    if (rev) return rev.length === 1 ? rev[0] : null;
    const ln = normName(last), fn = normName(first);
    if (!ln || !fn) return null;
    const byLast = [...byName].filter(([n]) => n === ln || n.endsWith(` ${ln}`));
    const firstWord = fn.split(" ")[0];
    const aliases = FIRST_ALIASES[firstWord] ?? [];
    return (
      one(byLast.filter(([n]) => n[0] === fn[0])) ??
      (aliases.length ? one(byLast.filter(([n]) => aliases.includes(n.split(" ")[0]))) : null) ??
      one([...byName].filter(([n]) => n.startsWith(`${fn} `) && n.includes(ln.split(" ")[0])))
    );
  };
}

type BoxLike = { games: Record<string, Partial<Record<Abbr, readonly (readonly number[])[]>>> };
type InjuryDays = { days: Record<string, { injuries: readonly { athlete: Athlete; team: Abbr }[] }> };
type ExactHit = Athlete | "ambiguous" | null;

/**
 * Exact-only lookup for a pool of players: normalized "First Last", family-name-first "Last First" (e.g. "Yang Hansen"),
 * or a known FIRST_ALIASES legal-name substitution. Returns "ambiguous" when 2+ athletes share the matched name, never
 * guessing via first-initial heuristics so unknown players cannot hijack active ones.
 */
function exactLookup(players: Iterable<readonly [Athlete, string]>): (name: string) => ExactHit {
  const byName = new Map<string, Athlete[]>();
  for (const [a, n] of players) {
    const key = normName(n);
    const list = byName.get(key) ?? [];
    if (!list.includes(a)) list.push(a);
    byName.set(key, list);
  }
  const pick = (list: Athlete[] | undefined): ExactHit => (list === undefined ? null : list.length === 1 ? list[0] : "ambiguous");
  return (name) => {
    const [last, first = ""] = name.split(/,\s*/);
    const full = pick(byName.get(normName(`${first} ${last}`)));
    if (full !== null) return full;
    const rev = pick(byName.get(normName(`${last} ${first}`)));
    if (rev !== null) return rev;
    const ln = normName(last), fn = normName(first);
    if (!ln || !fn) return null;
    const [firstWord, ...rest] = fn.split(" ");
    const aliases = FIRST_ALIASES[firstWord];
    if (!aliases) return null;
    const hits: Athlete[] = [];
    for (const al of aliases) {
      for (const a of byName.get(normName(`${al} ${rest.join(" ")} ${last}`)) ?? []) {
        if (!hits.includes(a)) hits.push(a);
      }
    }
    return hits.length === 0 ? null : hits.length === 1 ? hits[0] : "ambiguous";
  };
}

/** Each team's players in a season: everyone with a box line for it, with his name from players.json. */
export function rosters(box: BoxLike, names: Readonly<Record<string, string>>): Map<Abbr, Map<Athlete, string>> {
  const out = new Map<Abbr, Map<Athlete, string>>();
  for (const sides of Object.values(box.games)) for (const [abbr, lines] of Object.entries(sides)) for (const l of lines ?? []) {
    const name = names[l[0]];
    if (name) (out.get(abbr) ?? out.set(abbr, new Map()).get(abbr)!).set(l[0], name);
  }
  return out;
}

/**
 * Deterministic `(team, "Last, First") => Athlete | null` matcher for live injury reports:
 * 1. Exact match on the team's current-season box roster.
 * 2. Exact match on the team's current-season ESPN injury roster (latest team per athlete), when supplied.
 * 3. Exact, unambiguous match in the active global pool (current-season box rosters + `recentBoxes`), resolving
 *    mid-season trades and injured offseason acquisitions before their debut without letting a same-initial teammate
 *    hijack them.
 * 4. Team-scoped fuzzy match (`nameMatcher`) on the team's box roster, then its ESPN injury roster (for shortened
 *    first names such as "Jones, Herb" -> "Herbert Jones").
 * 5. Exact, unambiguous match across all of `names` (`players.json`), returning null whenever 2+ players share a name.
 */
export function matchReport(
  teamRosters: ReadonlyMap<Abbr, ReadonlyMap<Athlete, string>>,
  names: Readonly<Record<string, string>>,
  options?: { recentBoxes?: readonly BoxLike[]; injuries?: InjuryDays },
): (abbr: Abbr, name: string) => Athlete | null {
  const teamExact = new Map<Abbr, (name: string) => ExactHit>();
  const teamFuzzy = new Map<Abbr, (name: string) => Athlete | null>();
  const active = new Map<Athlete, string>();
  for (const [abbr, players] of teamRosters) {
    teamExact.set(abbr, exactLookup(players));
    teamFuzzy.set(abbr, nameMatcher(players));
    for (const [a, n] of players) active.set(a, n);
  }
  for (const b of options?.recentBoxes ?? []) {
    for (const sides of Object.values(b.games)) {
      for (const lines of Object.values(sides)) {
        for (const l of lines ?? []) {
          const n = names[l[0]];
          if (n) active.set(l[0], n);
        }
      }
    }
  }
  const injExact = new Map<Abbr, (name: string) => ExactHit>();
  const injFuzzy = new Map<Abbr, (name: string) => Athlete | null>();
  if (options?.injuries) {
    const latest = new Map<Athlete, Abbr>();
    for (const day of Object.keys(options.injuries.days).sort()) {
      for (const e of options.injuries.days[day].injuries) latest.set(e.athlete, e.team);
    }
    const byTeam = new Map<Abbr, Map<Athlete, string>>();
    for (const [a, abbr] of latest) {
      const n = names[a];
      if (!n) continue;
      (byTeam.get(abbr) ?? byTeam.set(abbr, new Map()).get(abbr)!).set(a, n);
    }
    for (const [abbr, players] of byTeam) {
      injExact.set(abbr, exactLookup(players));
      injFuzzy.set(abbr, nameMatcher(players));
    }
  }
  const activeExact = exactLookup(active);
  const allEntries: [Athlete, string][] = [];
  for (const [id, n] of Object.entries(names)) {
    if (/^\d+$/.test(id) && n) allEntries.push([Number(id), n]);
  }
  const allExact = exactLookup(allEntries);

  return (abbr, name) => {
    const t1 = teamExact.get(abbr)?.(name) ?? null;
    if (t1 === "ambiguous") return null;
    if (t1 !== null) return t1;

    const t2 = injExact.get(abbr)?.(name) ?? null;
    if (t2 === "ambiguous") return null;
    if (t2 !== null) return t2;

    const t3 = activeExact(name);
    if (t3 === "ambiguous") return null;
    if (t3 !== null) return t3;

    const t4 = teamFuzzy.get(abbr)?.(name) ?? null;
    if (t4 !== null) return t4;

    const t5 = injFuzzy.get(abbr)?.(name) ?? null;
    if (t5 !== null) return t5;

    const t6 = allExact(name);
    return typeof t6 === "number" ? t6 : null;
  };
}

/** One side's statuses, by athlete id. */
export type SideReport = Record<string, NbaStatus>;
/**
 * A game's report: when the report was published (US Eastern), when the fetch saved it if it was saved live, each
 * side's statuses, null for a side the report did not cover or had not submitted, and the names it could not match.
 */
export type GameReport = { published: string; fetched?: string; home: SideReport | null; away: SideReport | null; unmatched?: string[] };
/** A season's archive: each game's report, by game id. */
export type NbaArchive = { season: string; games: Record<string, GameReport> };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isSide = (v: unknown): v is SideReport | null => v === null || (isRecord(v) && Object.entries(v).every(([k, s]) => /^\d+$/.test(k) && typeof s === "string" && STATUS.has(s)));

/** `raw` as `id`'s archive, from src/data/nba-reports/<id>.json. The fetch wrote it, so anything malformed throws. */
export function parseNbaArchive(raw: unknown, id: string): NbaArchive {
  const where = `src/data/nba-reports/${id}.json`;
  if (!isRecord(raw) || raw.season !== id || !isRecord(raw.games)) throw new Error(`${where}: expected { season: "${id}", games }`);
  for (const [game, r] of Object.entries(raw.games)) {
    if (!isRecord(r) || typeof r.published !== "string" || !isSide(r.home) || !isSide(r.away)) throw new Error(`${where}: game ${game} is malformed`);
  }
  return raw as NbaArchive;
}

/** A game's two sides from `report`: each side's matched statuses, null for a side the report does not list as submitted, or null for the game when neither is. */
export function gameSides(game: Pick<Game, "t" | "home" | "away">, report: NbaReport, match: (team: Abbr, name: string) => Athlete | null): Omit<GameReport, "published" | "fetched"> | null {
  const date = dayKey(game.t);
  const listed = new Map(report.teams.filter((t) => t.date === date).map((t) => [t.team, t.submitted]));
  if (!listed.has(game.home) && !listed.has(game.away)) return null;
  const unmatched: string[] = [];
  const side = (abbr: Abbr): SideReport | null => {
    if (!listed.get(abbr)) return null;
    const out: SideReport = {};
    for (const e of report.entries) {
      if (e.date !== date || e.team !== abbr) continue;
      const a = match(abbr, e.name);
      if (a === null) unmatched.push(`${abbr} ${e.name}`);
      else out[a] = e.status;
    }
    return out;
  };
  const home = side(game.home), away = side(game.away);
  if (!home && !away) return null;
  return unmatched.length ? { home, away, unmatched } : { home, away };
}

/**
 * `archive` with `report` set on every game it covers whose tip-off is after `now`, an ISO time: a later report
 * replaces an earlier one until the game begins, and never after. A report that says the same about a game keeps the
 * earlier one's times, so a run with nothing new changes nothing. Returns the new archive and how many games changed.
 */
export function withNbaReport(archive: NbaArchive, data: SeasonData, report: NbaReport, match: (team: Abbr, name: string) => Athlete | null, now: string): { archive: NbaArchive; changed: number } {
  if (!report.published) return { archive, changed: 0 };
  const games = { ...archive.games };
  let changed = 0;
  for (const g of data.games) {
    if (Date.parse(g.t) <= Date.parse(now)) continue;
    const sides = gameSides(g, report, match);
    if (!sides) continue;
    const next: GameReport = { published: report.published, fetched: now, ...sides };
    const before = games[g.id];
    const said = (r: GameReport) => JSON.stringify([r.home, r.away, r.unmatched ?? []]);
    if (before && said(before) === said(next)) continue;
    games[g.id] = next;
    changed++;
  }
  return { archive: { season: archive.season, games: Object.fromEntries(Object.entries(games).sort(([x], [y]) => x.localeCompare(y))) }, changed };
}

const clock = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const easternHour = (iso: string) => { const [h, m] = clock.format(new Date(iso)).split(":").map(Number); return h + m / 60; };

/**
 * The archived report a past game is read with, as its Eastern day and hour: the league publishes on the hour, and
 * none before 11 AM. Without `lead`, version 4's plan (docs/model-v4.md): the latest at least 90 minutes before the
 * tip, no later than 5 PM, and for a tip before 12:30 PM the night before's 8 PM report. With `lead` minutes, the
 * latest file named for an hour at least that long before the tip, or the night before's when that is before 11 AM; the
 * caller steps back while the report's printed time fails inTime().
 */
const stamp = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
/**
 * Whether a report that prints `published` as its time, Eastern as "YYYY-MM-DDTHH:MM", came out at least `lead` minutes
 * before the tip `t`. The league's file named for an hour has printed half past it, so the name alone does not say.
 */
export function inTime(published: string, t: string, lead: number): boolean {
  const p = Object.fromEntries(stamp.formatToParts(new Date(Date.parse(t) - lead * 60_000)).map((x) => [x.type, x.value]));
  return published <= `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

export function historyReport(t: string, lead?: number): [day: string, hour: number] {
  const day = dayKey(t), hour = easternHour(t);
  if (lead === undefined) return hour < 12.5 ? [addDays(day, -1), 20] : [day, Math.max(11, Math.min(17, Math.floor(hour - 1.5)))];
  const latest = Math.floor(hour - lead / 60);
  return latest < 11 ? [addDays(day, -1), 20] : [day, latest];
}
