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

`npm run expert-check` sets the ranking beside expert judgments: All-NBA and MVP votes for 2016-17 to 2025-26, on each regular season's last day, and nine of The Ringer's Top 100 lists from April 2023 to November 2026, each on its own day. Experts are a check, never a target. Nothing in the model or the ranking was tuned to them. They only point at players worth a look, because a player ranked far from every expert view is either a bug or a real disagreement. The data and their sources are in `scripts/expert-lists/`.

Agreement, as Spearman's rank correlation over each list's players, value a game against rating per 48 (measured 1 December 2026):

| List | Rating per 48 | Value a game |
| --- | --- | --- |
| All-NBA points, 10 seasons, median | 0.58 | 0.62 |
| Ringer Top 100, 9 lists, median | 0.61 | 0.70 |
| Ringer, 20 November 2026 | 0.61 | 0.71 |

Value a game agrees better in 16 of the 19 lists.

## What the check found that was wrong

Each of these was a bug, and each is fixed. Each fix has a test that fails without it.

- **Missing box scores.** No box score was on file for any game involving New Orleans or Chicago in 2015-16 to 2017-18, about 13% of those seasons' games. Anthony Davis, Jimmy Butler and DeMarcus Cousins were unrated in seasons they made All-NBA. Refetched in their own PR. Until it merges, the check still flags Davis and Butler in 2016-17 and 2017-18.
- **Last season's injuries carried over the summer.** A player hurt at the end of a season stayed unranked until he had played 5 games of the next. Luka Doncic and Victor Wembanyama were unranked at preseason samples experts had in their top 12. Team games now count from each season's first.
- **Players back from injury stayed unranked.** Jalen Brunson, back for the last games of 2024-25 and named to the All-NBA second team, was unranked at season's end. A player who has played any of his team's last 3 games is ranked again.
- **The check misread the season's end.** It treated a regular season's last day as the next season's preseason, and ranked injured players such as Stephen Curry in 2019-20 (5 games). Fixed in the check.
- **The check ignored the award rules.** From 2023-24 a player needs 65 games for All-NBA or MVP, so "our top 10 with no vote" says nothing about a player short of it. The check now applies the rule.

## What remains, and why

After those fixes, 56 flags remain across the 19 lists. None is a bug. Each falls in one of three groups.

**The experts rate a high-usage scorer far above us, and his team's results with him don't back them.** On-off is his team's net points per 100 possessions with him on the floor, less with him off, from the play-by-play record. These are raw figures, before adjusting for teammates:

| Player | Season | Ours | Theirs | On-off |
| --- | --- | --- | --- | --- |
| Jaylen Brown | 2022-23 to 2025-26 | 117th to 223rd | All-NBA 2nd team twice, Ringer 10th to 25th | -3.3, -5.9, +1.4, -3.5 |
| DeMar DeRozan | 2016-17 | 95th | All-NBA 3rd team | -7.5 |
| Jalen Williams | 2024-25 | 67th | All-NBA 3rd team | -4.6 |
| De'Aaron Fox | 2022-23 | 70th | All-NBA 3rd team | -1.4 |
| Evan Mobley | 2024-25 | 78th | All-NBA 2nd team | +1.9 |
| Paolo Banchero | 2024-25 | 122nd | Ringer 23rd | +2.0 |
| Jalen Johnson | 2025-26 | 57th | All-NBA 3rd team | +2.1 |
| Devin Booker | 2021-22 | 31st | MVP voting 4th | +1.5 |

Jamal Murray (76th to 138th, Ringer 15th to 23rd) has a strong raw on-off, +16.0 in 2024-25. Split by who else is on the floor, it isn't his: Denver's lineups with neither him nor Nikola Jokic were badly outscored (-23.8 per 100). With Jokic on, adding Murray is worth +1.6 to +4.9 per 100, about an average starter's worth, which is where his rating sits.

**We rate a player above the experts, and his team's results back us.** Kyle Lowry (+14.5) and Mike Conley (+10.6) in 2016-17, Kemba Walker (+9.3) in 2017-18, James Harden (+3.1) in 2021-22, Walker Kessler (+6.6) in 2022-23, and Neemias Queta (+8.5) and VJ Edgecombe (+4.0) in 2025-26.

**Availability.** Experts rank some players we don't, and the reverse:
- We don't rank players out injured that the experts keep: Kawhi Leonard and Giannis Antetokounmpo mid-season, and Wembanyama after his 2024-25 season ended.
- We rank players the experts leave out for a season-ending injury not yet played through: Tyrese Haliburton, Fred VanVleet, Kyrie Irving and Jayson Tatum at the start of 2025-26. The model has no injury information before a season starts.
- We rank players in our top 10 that voters passed over for missing games before the 65-game rule existed: Paul George (31 games) in 2021-22, Karl-Anthony Towns (50) in 2020-21, and Curry (5) in 2019-20.

## Is the model wrong about high-usage players?

The first group runs one way: the experts rate high-usage scorers above us. The model can be tested on that directly.

Take each season's ratings on the day before its first game, and use them to predict that season's lineup-by-lineup margins. Add the player's usage from the season before (field-goal attempts, free-throw attempts and turnovers per 36 minutes), and let the data choose its weight on 2016-17 to 2021-22. Then score it on 2022-23 to 2026-27. If the model undervalues high-usage players, the usage term helps.

It doesn't. Weighted R² × 1,000 on the later seasons is 5.885 without it, 5.883 with usage and 5.877 with assists (`scripts/prototype-display-rating.ts` holds the stint test; the usage version is in the session's record). The model's ratings already predict later lineups as well as it can with usage added. So the gap with the experts on these players reflects what lineups do with them, not a blind spot the data can find.

## Limits

- **Plus-minus splits credit between players who share the floor only as well as their minutes apart allow.** Murray's case shows the split working. A pair who almost never play apart would be harder.
- **Availability is read from box scores, not injury reports.** The ranking can't know before a season that a player will miss it.
- **The usage test reads one season ahead.** It says nothing about a player's value in the playoffs, which experts weigh.
