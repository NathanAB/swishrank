// CLI generator for reusable SwishRank social graphics.
// Usage:
//   npm run card -- games
//   npm run card -- games --title "NBA Cup Quarterfinals · Dec 5" --out ~/Downloads/cup.png
//   npm run card -- games --games BOS-DET,MEM-POR --min-impact 1.5 --max-injuries 4 --local
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { renderCardToFile, REPO_ROOT } from "./social/kit.ts";
import { buildGamesCard, loadGamesCardInput } from "./social/templates/games.ts";

const HELP = `Usage: npm run card -- <template> [options]

Templates:
  games    Mobile-first game slate cards with SwishRank split bars & injury impacts

Options (games):
  --title <text>         Header title (default: "NBA Games · <day>")
  --games <list>         Comma-separated matchups, e.g. BOS-DET,MEM-POR
  --min-impact <pct>     Minimum injury win-prob impact % to show (default: 1.5)
  --max-injuries <n>     Max injury rows per game (default: 4)
  --limit <n>            Max games when --games is omitted (default: 3)
  --base-url <url>       API origin (default: https://swishrank.com)
  --out <path>           Output PNG path (default: .cache/cards/games-<day>.png)
  -h, --help             Show this help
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

  if (template !== "games") {
    console.error(`Unknown template "${template}". Available: games`);
    process.exit(1);
  }

  const gamesFilter = values.games ? values.games.split(",").map((s) => s.trim()).filter(Boolean) : undefined;
  const minImpact = values["min-impact"] !== undefined ? Number(values["min-impact"]) : undefined;
  const maxInjuries = values["max-injuries"] !== undefined ? Number(values["max-injuries"]) : undefined;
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
  console.log(`Wrote ${outPath} (${width}x${height}, ${(bytes / 1024).toFixed(1)} KB)`);
}

await main();
