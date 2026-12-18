# SwishRank

Ratings and game chances for NBA teams, built from game results and what each player does and causes on the floor.

## Language

### Teams

**Power rankings / rating**:
A team's displayed strength number (1000 = league average) and 1–30 rank.
_Avoid_: Elo (internal model shorthand only — never use the word "Elo" in UI, graphics, metadata, or social copy)

### Players

**Box rating**:
A player's rating from his own box-score lines: what he personally scored, rebounded, passed, stole, blocked and gave away. Displayed as **Box score** on the same 0 = replacement scale as Total Rating.
_Avoid_: Game Score rating, stats rating

**Plus-minus rating**:
A player's rating from the scoreline while he is on the floor, adjusted for the teammates and opponents out there with him.
_Avoid_: on-court rating (his box score happens on the court too), raw plus-minus (which credits a player for his teammates), bare "Plus-minus" beside a rating number, APM, RAPM

**Presence**:
The displayed part of a player's rating beyond what his box score predicts (defense, spacing, screening, lineup fit and team game results), so Box score + Presence = Total Rating on every page.
_Avoid_: labeling this beyond-box component "Plus-minus rating" (readers mistake it for raw or total plus-minus)

**Stint**:
A stretch of a game in which the same ten players are on the floor, with each side's points and three-point shots in it. The plus-minus rating is fitted from every game's stints.
_Avoid_: Shift (one player's time on the floor), lineup (the players a game is predicted with)

**Lineup**:
The players a game is predicted with, each counted for the minutes the model expects him to play. Version 5 builds it from the team's recent roster, each player at his chance of playing.
_Avoid_: Rotation (the players a team's shown rating counts), stint (ten players on the floor together)

**Player value**:
The single number the model settles on for a player, which his team's rating and each game's chance count for his minutes.
_Avoid_: Player rating, impact

**Value a game**:
What the players page ranks by, in rating points, not points scored: a player's value less a fixed replacement-level baseline (−40 rating points per 48 minutes below league average), times his minutes a game over his last 20 games, over 48. A player stays ranked while missing up to 24 straight team games this season (marked Out with a dotted line from 5 missed) and drops off after 25 in a row until he plays again; everyone is ranked before his team's first game.
_Avoid_: points over replacement (readers take it for points scored), total (the code's short name for it), per-48 rating (his value itself)
