// Today's NBA slate: pre-game win probabilities, lineup/injury Elo swings, playoff/title stakes,
// and per-player injury impact (exact win-probability swing if a listed player plays vs. sits)
// computed directly from matchupPreview() and recomputeMatchup().
import {
  dayKey,
  type Abbr,
  type Game,
  type ModelInputs,
  type Season,
} from "./elo.ts";
import { fixture, type Fixture } from "./fixtures.ts";
import type { InjuryRecord, Tally } from "./injury-record.ts";
import {
  matchupPreview,
  recomputeMatchup,
  type MatchupPreview,
} from "./matchup.ts";
import type { GameReport, NbaStatus } from "./nba-report.ts";
import type { GameStake } from "./odds.ts";
import type { Athlete } from "./players.ts";
import { standingsRecord } from "./teams.ts";

export type ActiveStatus = Extract<
  NbaStatus,
  "Out" | "Doubtful" | "Questionable" | "Probable"
>;
const ACTIVE_STATUSES = new Set<string>([
  "Out",
  "Doubtful",
  "Questionable",
  "Probable",
]);

export type SlateInjury = {
  id: Athlete;
  name: string;
  link?: string;
  team: Abbr;
  teamShort: string;
  teamTint: string;
  opp: Abbr;
  oppShort: string;
  side: "away" | "home";
  status: ActiveStatus;
  /** Learned play probability from the model, 0 to 1. */
  plays: number;
  /** Fitted value per 48 minutes on the Elo scale. */
  value: number;
  /** Expected minutes if healthy. */
  usualMinutes: number;
  /** Exact Elo shift for his team between playing (100%) vs. sitting (0%). */
  eloSwing: number;
  /** Exact percentage-point win-probability shift (0–100) between playing vs. sitting. */
  winSwingPct: number;
  /** His team's win chance (0 to 1) if he plays vs. if he sits. */
  winIfIn: number;
  winIfOut: number;
  /** Historical Questionable play record when listed at least MIN_QUESTIONABLE times. */
  histQuestionable: Tally | null;
  gameId: string;
  gameHref: string;
  gameLabel: string;
  tipOff: string;
  reportPublished: string | null;
};

export type SlateGame = {
  game: Game;
  fixture: Fixture;
  awayName: string;
  awayShort: string;
  awayRank: number;
  awayRating: number;
  awayRecord: [number, number];
  awayTint: string;
  awayHref: string;
  homeName: string;
  homeShort: string;
  homeRank: number;
  homeRating: number;
  homeRecord: [number, number];
  homeTint: string;
  homeHref: string;
  gameHref: string;
  /** Expected Elo gap (positive favors home). */
  gap: number;
  /** Lineups & injuries Elo edge (positive favors home). */
  lineupsEdge: number;
  /** Back-to-back Elo edge (positive favors home). */
  b2bEdge: number;
  reportPublished: string | null;
  stake?: GameStake;
  /** Highest playoff or title odds swing in percentage points for either side. */
  maxSwing: number;
  /** Key Out/Doubtful/Questionable/Probable players in this game, largest swing first. */
  injuries: SlateInjury[];
  preview: MatchupPreview | null;
};

export type TodaySlate = {
  /** US Eastern date YYYY-MM-DD of the shown slate, or null when no upcoming games remain. */
  day: string | null;
  /** True when `day === today`; false when showing the next scheduled game day. */
  isToday: boolean;
  games: SlateGame[];
  /** Every Out/Doubtful/Questionable/Probable player across the slate, largest win-probability swing first. */
  injuries: SlateInjury[];
  /** Latest NBA injury report timestamp (US Eastern "YYYY-MM-DDTHH:MM") among the slate's games, or null. */
  latestReport: string | null;
  highlights: {
    gameOfNight: SlateGame | null;
    closestGame: SlateGame | null;
    biggestFavorite: SlateGame | null;
    biggestInjuryShift: SlateGame | null;
  };
};

export type SlateLookups = {
  nameOf: (id: Athlete) => string;
  linkOf: (id: Athlete) => string | undefined;
  teamHref: (abbr: Abbr) => string;
  gameHref: (game: Game) => string;
  tintOf: (abbr: Abbr) => string;
};

/** Builds the active game-day slate (today, or the next upcoming game day) with full injury-impact calculations. */
export function buildTodaySlate(
  model: Season,
  today: string,
  inputs: ModelInputs | undefined,
  reportFor: (gameId: string) => GameReport | undefined,
  stakes: Readonly<Record<string, GameStake>> | undefined,
  injuryRecord: InjuryRecord | undefined,
  look: SlateLookups,
): TodaySlate {
  const future = model.upcoming
    .filter((g) => dayKey(g.t) >= today)
    .sort((a, b) => a.t.localeCompare(b.t));

  if (future.length === 0) {
    return {
      day: null,
      isToday: false,
      games: [],
      injuries: [],
      latestReport: null,
      highlights: {
        gameOfNight: null,
        closestGame: null,
        biggestFavorite: null,
        biggestInjuryShift: null,
      },
    };
  }

  const day = dayKey(future[0].t);
  const dayGames = future.filter((g) => dayKey(g.t) === day);
  const histByAthlete = new Map<Athlete, Tally>(
    (injuryRecord?.players ?? []).map((p) => [p.athlete, p.questionable]),
  );

  const games: SlateGame[] = [];
  const allInjuries: SlateInjury[] = [];
  let latestReport: string | null = null;

  for (const game of dayGames) {
    const f = fixture(game, model);
    const report = reportFor(game.id);
    const preview = matchupPreview(model, inputs, report, game, {
      nameOf: look.nameOf,
      linkOf: look.linkOf,
    });
    const awayTeam = model.data.teams[game.away];
    const homeTeam = model.data.teams[game.home];
    const gameHref = look.gameHref(game);
    const gameLabel = `${awayTeam.short} ${game.neutral ? "vs" : "at"} ${homeTeam.short}`;
    const reportPublished =
      preview?.reportPublished ?? report?.published ?? null;
    if (reportPublished && (!latestReport || reportPublished > latestReport))
      latestReport = reportPublished;

    const gameInjuries: SlateInjury[] = [];
    if (preview) {
      const sides = [
        {
          side: "away" as const,
          data: preview.sim.away,
          opp: game.home,
          oppShort: homeTeam.short,
        },
        {
          side: "home" as const,
          data: preview.sim.home,
          opp: game.away,
          oppShort: awayTeam.short,
        },
      ];
      for (const s of sides) {
        for (const p of s.data.players) {
          if (!p.status || !ACTIVE_STATUSES.has(p.status)) continue;
          const inRes = recomputeMatchup(preview.sim, { [p.id]: "in" });
          const outRes = recomputeMatchup(preview.sim, { [p.id]: "out" });
          const winIfIn = s.side === "home" ? inRes.pHome : inRes.pAway;
          const winIfOut = s.side === "home" ? outRes.pHome : outRes.pAway;
          const eloSwing = Math.round(
            Math.abs(inRes.totalGap - outRes.totalGap),
          );
          const winSwingPct =
            Math.round(Math.abs(winIfIn - winIfOut) * 1000) / 10;
          const entry: SlateInjury = {
            id: p.id,
            name: p.name,
            link: p.link,
            team: s.data.abbr,
            teamShort: s.data.short,
            teamTint: look.tintOf(s.data.abbr),
            opp: s.opp,
            oppShort: s.oppShort,
            side: s.side,
            status: p.status as ActiveStatus,
            plays: p.plays,
            value: p.value,
            usualMinutes: Math.round(p.usual),
            eloSwing,
            winSwingPct,
            winIfIn,
            winIfOut,
            histQuestionable: histByAthlete.get(p.id) ?? null,
            gameId: game.id,
            gameHref,
            gameLabel,
            tipOff: game.t,
            reportPublished,
          };
          gameInjuries.push(entry);
          allInjuries.push(entry);
        }
      }
      gameInjuries.sort(
        (a, b) =>
          b.winSwingPct - a.winSwingPct ||
          b.eloSwing - a.eloSwing ||
          a.name.localeCompare(b.name),
      );
    }

    const stake = stakes?.[game.id];
    games.push({
      game,
      fixture: f,
      awayName: awayTeam.name,
      awayShort: awayTeam.short,
      awayRank: model.rank[game.away],
      awayRating: model.r[game.away],
      awayRecord: standingsRecord(model, game.away),
      awayTint: look.tintOf(game.away),
      awayHref: look.teamHref(game.away),
      homeName: homeTeam.name,
      homeShort: homeTeam.short,
      homeRank: model.rank[game.home],
      homeRating: model.r[game.home],
      homeRecord: standingsRecord(model, game.home),
      homeTint: look.tintOf(game.home),
      homeHref: look.teamHref(game.home),
      gameHref,
      gap: model.gaps[game.id] ?? 0,
      lineupsEdge: preview?.result.lineupsEdge ?? 0,
      b2bEdge: model.b2b[game.id] ?? 0,
      reportPublished,
      stake,
      maxSwing: stake?.maxSwing ?? 0,
      injuries: gameInjuries,
      preview,
    });
  }

  allInjuries.sort(
    (a, b) =>
      b.winSwingPct - a.winSwingPct ||
      b.eloSwing - a.eloSwing ||
      b.value - a.value ||
      a.name.localeCompare(b.name),
  );

  const favChance = (g: SlateGame) =>
    Math.max(g.fixture.lines[0].chance, g.fixture.lines[1].chance);
  const closeness = (g: SlateGame) => Math.abs(g.fixture.lines[0].chance - 0.5);
  // Game of the night: highest playoff/title stake if meaningful (>= 2%), else best combined-strength close matchup.
  const gameOfNight =
    [...games].sort((a, b) => {
      const aStake = a.maxSwing >= 2 ? a.maxSwing : 0;
      const bStake = b.maxSwing >= 2 ? b.maxSwing : 0;
      if (bStake !== aStake) return bStake - aStake;
      const aQuality =
        (a.awayRating + a.homeRating) / 2 - Math.abs(a.gap) * 0.4;
      const bQuality =
        (b.awayRating + b.homeRating) / 2 - Math.abs(b.gap) * 0.4;
      return bQuality - aQuality;
    })[0] ?? null;

  const closestGame =
    [...games].sort((a, b) => closeness(a) - closeness(b))[0] ?? null;
  const biggestFavorite =
    [...games].sort((a, b) => favChance(b) - favChance(a))[0] ?? null;
  const biggestInjuryShift =
    [...games]
      .filter((g) => Math.abs(Math.round(g.lineupsEdge)) > 0)
      .sort((a, b) => Math.abs(b.lineupsEdge) - Math.abs(a.lineupsEdge))[0] ??
    null;

  return {
    day,
    isToday: day === today,
    games,
    injuries: allInjuries,
    latestReport,
    highlights: {
      gameOfNight,
      closestGame,
      biggestFavorite,
      biggestInjuryShift,
    },
  };
}
