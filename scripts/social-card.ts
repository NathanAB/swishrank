// CLI generator for reusable SwishRank social graphics.
// Usage:
//   npm run card -- games
//   npm run card -- games --title "NBA Cup Quarterfinals · Dec 5" --out ~/Downloads/cup.png
//   npm run card -- rankings
//   npm run card -- rankings --right spark --out ~/Downloads/rankings.png
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { renderCardToFile, REPO_ROOT } from "./social/kit.ts";
import {
  buildGamesCard,
  loadGamesCardInput,
} from "./social/templates/games.ts";
import {
  buildPlayerRankCard,
  loadPlayerRankCardInput,
} from "./social/templates/player-rank.ts";
import {
  buildRankingsCard,
  loadRankingsCardInput,
  type RankingsRightColumn,
} from "./social/templates/rankings.ts";
import {
  buildTeamRotationCard,
  loadTeamRotationCardInput,
} from "./social/templates/team-rotation.ts";

const HELP = `Usage: npm run card -- <template> [options]

Templates:
  games          Mobile-first game slate cards with SwishRank split bars & injury impacts
  rankings       Full 1–30 NBA power rankings with rank moves & diverging rating bars
  player-rank    Single-season NBA player rank climb/drop curve (inverted rank axis)
  team-rotation  Team rotation win % added per game diverging bar chart

Common options:
  --title <text>         Header title (default: auto)
  --base-url <url>       API/site origin (default: https://swishrank.com)
  --out <path>           Output PNG path (default: .cache/cards/<template>-<id>.png)
  -h, --help             Show this help

Options (games):
  --games <list>         Comma-separated matchups, e.g. BOS-DET,MEM-POR
  --min-impact <pct>     Minimum injury win-prob impact % to show (default: 1.5)
  --max-injuries <n>     Max injury rows per game (default: 4)
  --limit <n>            Max games when --games is omitted (default: 3)

Options (rankings):
  --right <col>          Far-right column: delta (7D, default) | spark | playoffs

Options (player-rank):
  --player <name|id>     Player name (exact or substring) or ESPN athlete ID
  --season <id>          Season ID (default: current season, e.g. 2026-27)

Options (team-rotation):
  --team <abbr|name>     Team abbreviation or name, e.g. MEM, OKC, Lakers
  --min-mpg <n>          Minimum minutes/game to show (default: 10)
  --max-players <n>      Max rotation players to show (default: 12)
  --highlight <target>   Highlight "top" (default), "none", or a player substring
`;

function expandHome(p: string): string {
  return p.startsWith("~/") ? join(homedir(), p.slice(2)) : resolve(p);
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      title: { type: "string" },
      games: { type: "string" },
      "min-impact": { type: "string" },
      "max-injuries": { type: "string" },
      limit: { type: "string" },
      right: { type: "string" },
      player: { type: "string" },
      season: { type: "string" },
      team: { type: "string" },
      "min-mpg": { type: "string" },
      "max-players": { type: "string" },
      highlight: { type: "string" },
      "base-url": { type: "string" },
      out: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  const template = positionals[0];
  if (values.help || !template) {
    console.log(HELP);
    process.exit(values.help ? 0 : 1);
  }

  if (template === "games") {
    const gamesFilter = values.games
      ? values.games
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    const minImpact =
      values["min-impact"] !== undefined
        ? Number(values["min-impact"])
        : undefined;
    const maxInjuries =
      values["max-injuries"] !== undefined
        ? Number(values["max-injuries"])
        : undefined;
    const limit = values.limit !== undefined ? Number(values.limit) : undefined;

    const { input, day } = await loadGamesCardInput({
      title: values.title,
      games: gamesFilter,
      minImpact,
      maxInjuries,
      limit,
      baseUrl: values["base-url"],
    });

    const { tree, width, height } = buildGamesCard(input);
    const outPath = values.out
      ? expandHome(values.out)
      : join(REPO_ROOT, ".cache", "cards", `games-${day}.png`);

    const bytes = await renderCardToFile(tree, width, height, outPath);
    console.log(
      `Wrote ${outPath} (${width}x${height}, ${(bytes / 1024).toFixed(1)} KB)`,
    );
    return;
  }

  if (template === "rankings") {
    const rightVal = values.right ?? "delta";
    if (
      rightVal !== "delta" &&
      rightVal !== "spark" &&
      rightVal !== "playoffs"
    ) {
      console.error(
        `Invalid --right "${rightVal}". Expected: delta | spark | playoffs`,
      );
      process.exit(1);
    }
    const { input, day } = await loadRankingsCardInput({
      title: values.title,
      right: rightVal as RankingsRightColumn,
      baseUrl: values["base-url"],
    });
    const { tree, width, height } = buildRankingsCard(input);
    const outPath = values.out
      ? expandHome(values.out)
      : join(REPO_ROOT, ".cache", "cards", `rankings-${day}.png`);

    const bytes = await renderCardToFile(tree, width, height, outPath);
    console.log(
      `Wrote ${outPath} (${width}x${height}, ${(bytes / 1024).toFixed(1)} KB)`,
    );
    return;
  }

  if (template === "player-rank") {
    if (!values.player) {
      console.error("player-rank requires --player <name|id>");
      process.exit(1);
    }
    const { input, slug } = loadPlayerRankCardInput({
      player: values.player,
      season: values.season,
      title: values.title,
    });
    const { tree, width, height } = buildPlayerRankCard(input);
    const outPath = values.out
      ? expandHome(values.out)
      : join(REPO_ROOT, ".cache", "cards", `player-rank-${slug}.png`);

    const bytes = await renderCardToFile(tree, width, height, outPath);
    console.log(
      `Wrote ${outPath} (${width}x${height}, ${(bytes / 1024).toFixed(1)} KB)`,
    );
    return;
  }

  if (template === "team-rotation") {
    if (!values.team) {
      console.error("team-rotation requires --team <abbr|name>");
      process.exit(1);
    }
    const minMpg =
      values["min-mpg"] !== undefined ? Number(values["min-mpg"]) : undefined;
    const maxPlayers =
      values["max-players"] !== undefined
        ? Number(values["max-players"])
        : undefined;
    const { input, slug } = await loadTeamRotationCardInput({
      team: values.team,
      season: values.season,
      minMpg,
      maxPlayers,
      highlight: values.highlight,
      title: values.title,
      baseUrl: values["base-url"],
    });
    const { tree, width, height } = buildTeamRotationCard(input);
    const outPath = values.out
      ? expandHome(values.out)
      : join(REPO_ROOT, ".cache", "cards", `team-rotation-${slug}.png`);

    const bytes = await renderCardToFile(tree, width, height, outPath);
    console.log(
      `Wrote ${outPath} (${width}x${height}, ${(bytes / 1024).toFixed(1)} KB)`,
    );
    return;
  }

  console.error(
    `Unknown template "${template}". Available: games, rankings, player-rank, team-rotation`,
  );
  process.exit(1);
}

await main();
