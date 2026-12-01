# The players ranking, and how it was checked

The players page ranks players by value a game: the rating points a player adds to his team over a replacement-level player, counting the minutes he plays (`src/lib/player-total.ts`). His rating per 48 minutes is the model's own number and prices every game. Value a game counts it for the minutes he plays, and only while he is playing. This page records why the ranking is built that way, how it was checked against expert judgments, and what is left where the two disagree.

## What is ranked

- **Rating per 48.** The model's player value (`docs/model-v6.md`): what he is worth to a team over a full 48 minutes against an average player.
- **Replacement level.** The median rating of the players ranked 301st to 400th by it, about -41 on 29 November 2026: a player a team can sign at any time.
- **Value a game** = (rating − replacement) × his minutes a game over his last 20 games, on any team and in any season, ÷ 48.
- **Who is ranked.** A player with 500 career minutes, while he plays regularly:
  - 5 of his team's last 20 games this season, or a quarter of them while it has played fewer;
  - or any of its last 3, so a player back from an injury counts again at once;
  - and everyone before his team's first game of a season.

Ranking by rating per 48 alone stretched a 20-minute bench role to 48 minutes and kept injured players ranked on old form. On 29 November 2026 it had Neemias Queta 11th and Alex Caruso 16th.

## How it was checked

`npm run expert-check` sets the ranking beside expert judgments: All-NBA and MVP votes for 2016-17 to 2025-26, on each regular season's last day, and nine of The Ringer's Top 100 lists from April 2023 to November 2026, each on its own day. Experts are a check, never a target: no weight or setting was fitted to them. They point at players worth a look, and a look led to two of the ranking's rules (the season reset and the last-3 rule below), each justified by what availability means and tested on its own. A player ranked far from every expert view is a bug, a real disagreement, or a case the data can't settle. The data and their sources are in `scripts/expert-lists/`.

Agreement, as Spearman's rank correlation over each list's players, value a game against rating per 48 (measured 1 December 2026):

| List | Rating per 48 | Value a game |
| --- | --- | --- |
| All-NBA points, 10 seasons, median | 0.58 | 0.62 |
| Ringer Top 100, 9 lists, median | 0.61 | 0.70 |
| Ringer, 20 November 2026 | 0.61 | 0.71 |

Value a game agrees better in 16 of the 19 lists.

## What the check found that was wrong

Each of these was a bug, and each is fixed. Each fix has a test that fails without it.

- **Missing box scores.** No box score was on file for any game involving New Orleans or Chicago in 2015-16 to 2017-18, about 13% of those seasons' games. Anthony Davis, Jimmy Butler and DeMarcus Cousins were unrated in seasons they made All-NBA. Being filled in a separate branch, not yet merged. Until it lands, the check still flags Davis and Butler in 2016-17 and 2017-18, and version 6's settings were chosen on the gapped seasons.
- **Last season's injuries carried over the summer.** A player hurt at the end of a season stayed unranked until he had played 5 games of the next. Luka Doncic and Victor Wembanyama were unranked at preseason samples experts had in their top 12. Team games now count from each season's first.
- **Players back from injury stayed unranked.** Jalen Brunson, back for the last games of 2024-25 and named to the All-NBA second team, was unranked at season's end. A player who has played any of his team's last 3 games is ranked again.
- **The check misread the season's end.** It treated a regular season's last day as the next season's preseason, and ranked injured players such as Stephen Curry in 2019-20 (5 games). Fixed in the check.
- **The check ignored the award rules.** From 2023-24 a player needs 65 games for All-NBA or MVP, so "our top 10 with no vote" says nothing about a player short of it. The check now applies the rule.

## What remains, and why

After those fixes, 56 flags remain across the 19 lists. On-off below is a team's net points per 100 possessions with the player on the floor, less with him off: raw, before adjusting for teammates, with no error bars. A season of on-off swings by several points on noise alone, so it points one way or the other, and settles nothing on its own.

**The experts rank him far above us, and his on-off gives them little support.**

| Player | Season | Ours | Theirs | On-off |
| --- | --- | --- | --- | --- |
| Jaylen Brown | 2022-23 to 2026-27 | 117th to 223rd | All-NBA 2nd team twice, Ringer 10th to 25th | -3.3, -5.9, +1.4, -3.5 |
| DeMar DeRozan | 2016-17 | 95th | All-NBA 3rd team | -7.5 |
| Jalen Williams | 2024-25, 2025-26 | 67th to 109th | All-NBA 3rd team, Ringer 15th to 25th | -4.6, +1.0 |
| De'Aaron Fox | 2022-23 | 70th | All-NBA 3rd team | -1.4 |
| Devin Booker | 2021-22 | 31st | MVP voting 4th | +1.5 |
| Paolo Banchero | 2024-25 | 122nd | Ringer 19th, 23rd | +2.0 |
| Jalen Johnson | 2025-26 | 57th | All-NBA 3rd team | +2.1 |

**The experts rank him far above us, and his on-off backs them.** Here our ranking may be too low:
- **Pascal Siakam** (2019-20): 79th, against the All-NBA 2nd team, with an on-off of +5.3.
- **Evan Mobley** (2023-24 to 2025-26): 76th to 115th, against the All-NBA 2nd team in 2024-25 and the Ringer's 13th to 24th. His on-off was +2.5, +1.9 and +5.5.
- **Jamal Murray** (2023-24 to 2026-27): 76th to 138th, against the Ringer's 15th to 23rd. His raw on-off is +3.2, +16.0 and +6.4. Split by Nikola Jokic, the evidence runs both ways:
  - With Jokic on, adding Murray is worth +2.8, +1.6 and +4.9 per 100, about an average starter, which is where his rating sits.
  - Without Jokic, Murray-led lineups beat lineups with neither of them by 19.9 per 100 in 2024-25 (-3.9 against -23.8), but lost to them in 2023-24 (-12.9 against -9.4).

The plus-minus adjustment gives part of a team's success to teammates, and for these three the split may be wrong. The data on file can't say which.

**We rank him far above the experts, and his on-off backs us:**
- Kyle Lowry (+14.5) and Mike Conley (+10.6) in 2016-17;
- Kemba Walker (+9.3) in 2017-18;
- James Harden (+3.1) in 2021-22;
- Walker Kessler (+6.6) in 2022-23;
- Neemias Queta (+8.5), VJ Edgecombe (+4.0) and Jimmy Butler (+8.4, 1,182 minutes) in 2025-26.

**We rank him far above the experts, and his on-off doesn't back us.** Joel Embiid was 11th by us in April 2025 against the Ringer's 81st, after 19 games and 574 minutes with an on-off of -5.3. His rank rests on his box score and earlier seasons. The Ringer was weighing his health, which the ranking doesn't see.

**Availability.** These come from the two lists ranking at different times or counting injuries differently:
- **Out injured mid-season:** we don't rank them, and the experts keep them. Kawhi Leonard and Giannis Antetokounmpo, and Victor Wembanyama after his 2024-25 season ended.
- **Out for the season ahead:** we rank them before it starts, and the experts leave them out. Tyrese Haliburton, Fred VanVleet, Kyrie Irving and Jayson Tatum at the start of 2025-26. The model has no injury information before a season starts.
- **Too few games for voters,** before the 65-game rule: Paul George (31 games) in 2021-22, Karl-Anthony Towns (50) in 2020-21, and Stephen Curry (5) in 2019-20.

**The data gap.** Anthony Davis and Jimmy Butler in 2016-17 and 2017-18, as above.

## Is the model wrong about high-usage players?

The first group runs one way: the experts rate high-usage scorers above us. The model can be tested on that directly.

Take each season's ratings on the day before its first game, and use them to predict that season's lineup-by-lineup margins. Add the player's usage from the season before (field-goal attempts, free-throw attempts and turnovers per 36 minutes), and let the data choose its weight on 2016-17 to 2021-22. Then score it on 2022-23 to 2026-27.

The usage term doesn't help. Weighted R² × 1,000 on the later seasons was 5.885 without it, 5.883 with usage and 5.877 with assists. There's no interval on these, and the measure explains under 1% of a lineup's margin, so this test can't detect a gap. It doesn't prove there isn't one. Splitting each rating back into its box-score and plus-minus parts scored 5.887, a hair better, and wasn't followed up.

## Limits

- **Plus-minus splits credit between players who share the floor only as well as their minutes apart allow.** Murray's case shows the split working. A pair who almost never play apart would be harder.
- **Availability is read from box scores, not injury reports.** The ranking can't know before a season that a player will miss it.
- **The usage test reads one season ahead.** It says nothing about a player's value in the playoffs, which experts weigh.
