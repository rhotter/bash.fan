# Design Doc: Playoff Odds Championship Wheel & Postseason Simulation

**Date:** 2026-11-29  
**Branch:** `feat/playoff-odds-wheel` (`.worktrees/playoff-odds-wheel`)  
**Status:** Implemented on branch `feat/playoff-odds-wheel` ([PR #83](https://github.com/rhotter/bash.fan/pull/83), 2026-11-29) — Includes Polish, SVG Export, `.500` Pace Chart, Methodology Empirical Stats & PRD/TDD Updates  

---

## 1. Intent & Why

BASH's Playoff Odds page (`/playoff-odds` and `/standings?view=odds`) currently answers *"Will we make playoffs, and what seed will we finish?"* via Sports Club Stats–style seed matrices, season trend charts, and Big Games. Players also want the signature **MoneyPuck-style concentric ring chart** showing every team's path all the way through the bracket — from making playoffs to advancing each round to winning the Cup.

This project adds:
1. **Postseason bracket simulation** inside BASH's existing deterministic 100,000-iteration Monte Carlo engine (and 20,000-iteration client What-If engine), covering Fall and Summer formats as well as live/completed playoffs.
2. **A responsive, single-SVG Championship Wheel** inspired by MoneyPuck's concentric circle chart, surfaced as a 2nd visual view alongside the default **Season Trends** charts.
3. **A `Cup %` column** inside `PlayoffOddsTable`'s Summary section so users can see championship odds right in the main table without cluttering it with per-round columns.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Simulate postseason bracket rounds inside `lib/playoff-odds.ts` using each iteration's already-drawn team strengths (`theta[i]`) and Bill James Log5 (zero home-rink advantage, sudden-death OT per Rule 411(b)).
- Support all BASH playoff formats accurately:
  - **7-team Fall (5 spots, Rule 412):** 1-game 4v5 Play-In → Best-of-3 Semis (`#1 vs PI`, `#2 vs #3`) → Best-of-3 Finals (`Make Playoffs` → `Make Semis` → `Make Finals` → `Win Cup`).
  - **4–6-team Fall (4 spots, Rule 412):** Best-of-3 Semis (`#1 vs #4`, `#2 vs #3`) → Best-of-3 Finals (`Make Playoffs` → `Make Finals` → `Win Cup`).
  - **Summer League (all teams qualify, Rule 219, single-elimination):** Keep the outer **`Make Playoffs`** ring (`100%` per team — an intentional Summer League running joke!) followed by bracket advancement rings (`Make Semis` → `Make Finals` → `Win Cup` for 5–6+ teams; `Make Finals` → `Win Cup` for 4 teams).
- Support **live in-progress playoffs** and **completed seasons** by passing season `is_playoff` games into `computePlayoffOdds()` so already-decided games/series lock in accurately.
- Render a clean, responsive, pure-SVG **Championship Wheel** (`components/playoff-odds-wheel.tsx`) with zero new npm dependencies, placed in a segmented switcher with **`Season Trends` (default)** and **`Championship Wheel` (2nd option)** above `PlayoffOddsTable`.
- Add a sortable **`Cup %`** column to `PlayoffOddsTable`'s **Summary** section (and no other round-% columns in the table).
- Keep the wheel live-reactive across all 4 Stats Models (`BASH Weighted`, `BASH Full-Strength Adj`, `50/50`, `SCS Classic`), client-side What-If game locks, and What-If Attendance overrides.
- Update `PlayoffOddsMethodology` to explain postseason bracket simulation briefly.

### Non-Goals
- **No per-round percentage columns in `PlayoffOddsTable`:** Only `Cup %` is added to the Summary group; `Make Semis` and `Make Finals` live in the Championship Wheel (and its hover/side breakdown).
- **No postseason Big Games / playoff-game What-If picker:** `BigGamesSection` remains focused on regular-season upcoming games (hiding once regular season completes, as today).
- **No historical timeline tracking of round/Cup odds:** `TimelinePoint` remains unchanged (`playoffPct`, `avgSeed`, `pts`, `ptsAbove500`); we do not slow down historical matchday replays by simulating brackets on past dates.
- **No external charting library additions:** Do not add amCharts, D3, Highcharts, or Plotly.

### Anti-Goals
- **Never perturb existing regular-season Monte Carlo odds or `stateHash`:** Postseason simulation must use an isolated deterministic PRNG stream (`bracketRand`) so existing `playoffPct`, `seedPcts`, `avgSeed`, `bigGames`, `whatIfRows`, and regular-season `stateHash` remain bit-for-bit identical.
- **Never copy MoneyPuck's non-responsive 6-stacked-SVG layout or overlapping text collisions:** The wheel must be a single `viewBox`-scaled `<svg>` that fits `375px` mobile viewports cleanly without horizontal clipping, z-index hover bugs, or ring titles colliding with slice percentages.
- **Never introduce extra `neon-http` DB round-trips:** `lib/fetch-playoff-odds.ts` already queries `g.is_playoff = true` in the main schedule query; reuse that same query by selecting bracket metadata columns (`bracket_round`, `series_id`, `series_game_number`).

---

## 3. Considered Approaches

### Page Layout Approaches
1. **Option A — Segmented Visual Switcher (`Season Trends` default | `Championship Wheel` 2nd option) *(Selected by user)***
   - **Design:** A clean accessible `tablist` right above the visualization card in `PlayoffOddsView` (All-Teams view) switching between `Season Trends` (default) and `Championship Wheel` (2nd option), with shallow URL sync (`?chart=wheel` via `window.history.replaceState`).
   - **Tradeoff:** Keeps above-the-fold height compact on desktop and mobile so `PlayoffOddsTable` stays immediately reachable, while giving the wheel full breathing room when opened.
2. **Option B — Stacked / Always-Visible Wheel Above Trends *(Rejected)***
   - **Design:** Always render the wheel above `PlayoffOddsLeagueCharts`.
   - **Tradeoff:** Adds ~450–550px of vertical scroll before the odds table, especially punishing on mobile.

### Rendering Engine Approaches
1. **Single Inline React SVG with Pure Polar Arc Geometry *(Selected — Designer Call)***
   - **Design:** Pure TypeScript geometry helpers (`polarToCartesian`, annular sector `<path>` generator handling `360°` full-ring edge cases) inside one `<svg viewBox="0 0 720 720">`. Zero new packages, exact DOM hit-testing per slice, Tailwind/CSS-variable theming, and effortless SSR/Vitest testing.
   - **Tradeoff:** ~200–250 lines of self-contained math instead of a library call, in exchange for zero bundle bloat and full control over BASH-specific polish (light-color contrast, non-colliding 12 o'clock ring badges, synced hover across rings).
2. **Recharts Nested `<Pie>` Rings *(Rejected)***
   - **Design:** Reuse already-installed `recharts` with multiple `<Pie innerRadius outerRadius>` series.
   - **Tradeoff:** Recharts' `<Pie>` fights custom 12 o'clock ring titles, perimeter logo placement with leader ticks, and synchronized multi-ring team highlighting, while producing heavier SVG trees and clunky mobile tooltips.
3. **amCharts v3 / D3 *(Rejected)***
   - **Design:** Mirror MoneyPuck's amCharts stack or install `d3-shape`.
   - **Tradeoff:** amCharts is legacy/heavy; installing `d3-shape` just for `arc()` adds a dependency for ~25 lines of trigonometry.

---

## 4. Architecture & Technical Design

### 4.1 Types & Data Contract (`lib/playoff-odds-types.ts`)

Add clean, backward-compatible optional fields (so any legacy cached snapshot hydrates safely without throwing or rendering `NaN`):

```ts
export type PlayoffOddsChartView = "trends" | "wheel"

export function parsePlayoffOddsChartView(
  value: string | null | undefined
): PlayoffOddsChartView {
  return value === "wheel" ? "wheel" : "trends"
}

export type PlayoffRoundKey = "makePlayoffs" | "makeSemis" | "makeFinals" | "winCup"

export interface PlayoffRoundDescriptor {
  key: PlayoffRoundKey
  /** Display label on the ring (e.g., "Make Playoffs", "Make Semis", "Make Finals", "Win Cup") */
  label: string
  /** Short label for narrow spaces / mobile strip (e.g., "Playoffs", "Semis", "Finals", "Win Cup") */
  shortLabel: string
  /** Expected number of advancing teams (e.g., 5, 4, 2, 1) — sum of team percentages equals slots * 100 */
  slots: number
}

export interface PlayoffBracketGame {
  id: string
  date: string
  time?: string
  awaySlug: string
  homeSlug: string
  awayScore: number | null
  homeScore: number | null
  status: "final" | "upcoming" | "live"
  gameType?: string | null
  bracketRound: string | null
  seriesId: string | null
  seriesGameNumber: number | null
}
```

Extensions on existing interfaces:
- On **`TeamOddsRow`**:
  - `roundPcts?: Partial<Record<PlayoffRoundKey, number>>` — stored at **3-decimal precision via `round3`** (`0..100`, matching `seedPcts` in `lib/playoff-odds.ts`) for each active round in `snapshot.playoffRounds`. Storing at `round3` ensures alive longshots (`0.001%–0.049%`) remain strictly `> 0` and format cleanly as `"<0.1%"` rather than rounding down to `0` / `"—"`. In Summer all-in seasons, `roundPcts.makePlayoffs` is `100` for every team.
  - `winCupPct?: number` — convenience mirror of `roundPcts?.winCup ?? 0` (stored at `round3`, `0..100`) used directly by `PlayoffOddsTable` sorting and display.
- On **`PlayoffOddsSnapshot`**:
  - `playoffRounds?: PlayoffRoundDescriptor[]` — ordered outermost → innermost (e.g., `["makePlayoffs", "makeSemis", "makeFinals", "winCup"]`). Empty array (`[]`) when `format.teamCount < 2 || format.playoffSpots < 2` (e.g., 0-game seasons).
  - `playoffGames?: PlayoffBracketGame[]` — compact postseason games passed through so client-side What-If re-simulation preserves bracket structure & series lengths.
  - `championSlug?: string | null` — set when a completed or clinched postseason has a decided champion (drives `"Won"` badge in `PlayoffOddsTable` and center champion badge in the wheel).

### 4.2 Data Fetching (`lib/fetch-playoff-odds.ts`)

No additional database queries — extend the **existing** `rawSql` schedule query's `SELECT` list with 3 columns already on `games`:
- `g.bracket_round`
- `g.series_id`
- `g.series_game_number`

*(Note: `g.time` and `g.game_type` are already selected in this query.)*

When iterating `rows` for `r.is_playoff`:
- Keep `actualPlayoffTeams` tracking unchanged (only `status === "final"` and `!isLegacyTeamSlug(slug)`).
- Collect `playoffGames: PlayoffBracketGame[]` **without** filtering out `"tbd"` via `isLegacyTeamSlug()` — because `isLegacyTeamSlug("tbd")` returns `true` in `lib/team-filters.ts`, and we explicitly need upcoming `"tbd"` bracket rows (like `bash-2026-2027`'s scheduled Play-In / Bo3 Semis / Bo3 Finals) to infer series lengths and bracket shape! Only exclude `seed-*` placeholders (`slug.toLowerCase().startsWith("seed-")`).
- Normalize nullable columns defensively (`r.bracket_round ?? null`, `r.series_id ?? null`, `r.series_game_number ?? null`, `r.time || "TBD"`, `r.game_type ?? null`) so existing unit-test row mocks without those fields stay backward-compatible.
- Pass `playoffGames` into `computePlayoffOdds()`.

Bump `unstable_cache` keys in `lib/cached-page-data.ts` from `v6` to `v7` (`"playoff-odds-active-v7"`, `"playoff-odds-completed-v7"`).

### 4.3 Postseason Bracket Specification & Ring Resolution (`lib/playoff-odds.ts`)

Add a pure helper `resolveBracketPlan(format, seasonType, playoffGames)` that determines:
1. **`rounds: PlayoffRoundDescriptor[]`** (outermost → innermost):
   - **0-game / degenerate guard:** If `format.teamCount < 2 || format.playoffSpots < 2`, return `{ rounds: [], ... }` immediately.
   - Otherwise, always starts with `{ key: "makePlayoffs", label: "Make Playoffs", shortLabel: "Playoffs", slots: format.playoffSpots }` — **including Summer seasons** where `format.allTeamsQualify === true` (so all teams share equal `100%` slices in the outer ring!).
   - Includes `{ key: "makeSemis", label: "Make Semis", shortLabel: "Semis", slots: 4 }` whenever `format.playoffSpots >= 5` (covers 7-team Fall 5-spot play-in, 5-team Summer play-in, 6-team Summer quarterfinals, and 7–8 team brackets).
   - Includes `{ key: "makeFinals", label: "Make Finals", shortLabel: "Finals", slots: 2 }` whenever `format.playoffSpots >= 3`.
   - Always ends with `{ key: "winCup", label: "Win Cup", shortLabel: "Win Cup", slots: 1 }`.
2. **Series lengths (`winsNeeded` per round):**
   - Official BASH defaults:
     - **Fall (`seasonType === "fall"`):** Play-In = `1` (`Bo1`), Quarterfinal = `1` (`Bo1`), Semifinal = `2` (`Bo3`), Final = `2` (`Bo3`).
     - **Summer (`seasonType === "summer"`):** All rounds = `1` (`Bo1` single-elimination).
   - When `playoffGames` contains entries with recognized `bracketRound` + `seriesId` (normalized via `normalizeRound()` from `lib/playoff-bracket-utils.ts`), compute per-series length as `seriesLen = Math.max(gameCount, maxSeriesGameNumber)` (matching `app/api/bash/admin/seasons/[id]/schedule/[gameId]/route.ts`). Use `winsNeeded = Math.floor(seriesLen / 2) + 1`, with one safety guard: for Fall `semifinal` or `final` rounds where every series in that round currently has `seriesLen === 1` and `0` final games (e.g., an admin has only scheduled Game 1 so far), retain Fall's Rule 412 Bo3 default (`winsNeeded = 2`).

### 4.4 Postseason Simulation Engine (`lib/playoff-odds.ts`)

Add `playoffGames?: PlayoffBracketGame[]` to `ComputePlayoffOddsOptions` and `runCoreSimulation`.

#### A. Hot-Loop Bracket Simulation (Active Regular Season & What-If)
When `state.remainingGames.length > 0 || lockedSim.length > 0` (active regular season or What-If with locked games):
- Instantiate an **isolated PRNG**: `const bracketRand = createPrng((seed ^ 0x9e3779b9) >>> 0)`. Never consume from the regular-season `rand` stream.
- Allocate flat typed accumulators: `semiHits = new Int32Array(T)`, `finalHits = new Int32Array(T)`, `cupHits = new Int32Array(T)`.
- Skip bracket simulation when `trackBracket === false` (e.g., inside `buildTimeline()` historical matchday replays and isolated What-If tail probes — zero impact on cold snapshot latency!).
- Helper `simSeries(teamA, teamB, winsNeeded, teamStrength, rng, winsA = 0, winsB = 0)` (zero-allocation):
  - If `winsA >= winsNeeded` return `teamA`; if `winsB >= winsNeeded` return `teamB`.
  - Compute single-game win probability `pA = log5(teamStrength[teamA], teamStrength[teamB])` (using the iteration's `theta` when `sampleStrengths === true`, else fixed `simStrengths`).
  - Fast paths when `winsA === 0 && winsB === 0`:
    - `winsNeeded === 1`: `return rng() < pA ? teamA : teamB`.
    - `winsNeeded === 2` (Bo3): exact closed-form `pSeriesA = pA * pA * (3 - 2 * pA)` with a single `rng() < pSeriesA` draw.
  - General path (for partial in-progress series like `1–0` or `winsNeeded >= 3`): loop remaining games `rng() < pA ? a++ : b++` until either side hits `winsNeeded`.
- Bracket execution from the iteration's Rule 213 `order[0..T-1]` (`s1 = order[0]`, `s2 = order[1]`, etc.):
  - **`playoffSpots === 5` (7-team Fall or 5-team Summer):**
    - Play-In: `piWinner = simSeries(s4, s5, playInWinsNeeded)`
    - Semis (`semiHits` credited to `s1, s2, s3, piWinner`): `sfAWinner = simSeries(s1, piWinner, semiWinsNeeded)`, `sfBWinner = simSeries(s2, s3, semiWinsNeeded)`
    - Finals (`finalHits` credited to `sfAWinner, sfBWinner`): `champ = simSeries(sfAWinner, sfBWinner, finalWinsNeeded)` → `cupHits[champ]++`
  - **`playoffSpots === 4` (6-team Fall or 4-team Summer):**
    - Semis: `sfAWinner = simSeries(s1, s4, semiWinsNeeded)`, `sfBWinner = simSeries(s2, s3, semiWinsNeeded)`
    - Finals (`finalHits` credited to `sfAWinner, sfBWinner`): `champ = simSeries(sfAWinner, sfBWinner, finalWinsNeeded)` → `cupHits[champ]++`
  - **`playoffSpots === 6` (6-team Summer):**
    - Quarterfinals: `qfBWinner = simSeries(s4, s5, qfWinsNeeded)`, `qfDWinner = simSeries(s3, s6, qfWinsNeeded)`
    - Semis (`semiHits` credited to `s1, s2, qfBWinner, qfDWinner`): `sfAWinner = simSeries(s1, qfBWinner, semiWinsNeeded)`, `sfBWinner = simSeries(s2, qfDWinner, semiWinsNeeded)`
    - Finals (`finalHits` credited to `sfAWinner, sfBWinner`): `champ = simSeries(sfAWinner, sfBWinner, finalWinsNeeded)` → `cupHits[champ]++`
  - **`playoffSpots === 7` (7-team all-in Summer):**
    - Play-In: `piWinner = simSeries(s6, s7, playInWinsNeeded)`
    - Quarterfinals: `qfBWinner = simSeries(s4, s5, qfWinsNeeded)`, `qfDWinner = simSeries(s3, piWinner, qfWinsNeeded)`
    - Semis (`s1 vs qfBWinner`, `s2 vs qfDWinner`) → Finals → Champion
  - **`playoffSpots >= 8`:**
    - Quarterfinals (`1v8`, `4v5`, `2v7`, `3v6`) → Semis (`W(1v8) vs W(4v5)`, `W(2v7) vs W(3v6)`) → Finals → Champion
  - **`playoffSpots === 3`:** `s1` bye, `s2 vs s3` → Finals (`s1 vs winner`) → Champion. **`playoffSpots === 2`:** `s1 vs s2` → Champion.
- Expected performance overhead: ~4–8 RNG calls per iteration = **< 10 ms** at 100k server iterations and **< 3 ms** at 20k client What-If iterations.

#### B. Completed Regular Season — Completed Historical vs. Live Playoffs vs. 0-Playoff-Game Fallback
When `state.remainingGames.length === 0 && lockedSim.length === 0` (the regular-season fast path in `runCoreSimulation`), evaluate these three mutually exclusive branches in order:

1. **Completed season with finalized playoff games (`seasonStatus === "completed"` and `finalPlayoffGames.length > 0`):**
   - Resolve exact deterministic `100% / 0%` advancement (no MC simulation needed):
   - **`makePlayoffs` rule (preserving `sum = slots * 100`):**
     - If `format.allTeamsQualify === true` (Summer League): `makePlayoffs = 100` for every team in `state.teams`.
     - Else (Fall League): `makePlayoffs = 100` strictly for actual finalized playoff participants (teams appearing in `finalPlayoffGames` that exist in `state.slugToIdx`, matching `resolvePlayoffFormat`'s `actualPlayoffTeamCount` rule), `0` for all others.
   - **Inner rounds when bracket metadata exists (`bracketRound` + `seriesId`, e.g., `2026-summer` and future seasons):**
     - Group games by `(normalizeRound(bracketRound), seriesId)` and scan all games in each series for non-`"tbd"` participants + final wins (exact same scan as `lib/playoff-bracket-utils.ts`).
     - `makeSemis = 100` for teams in `semifinal` or `final` series; `makeFinals = 100` for teams in `final` series; `winCup = 100` (`championSlug`) for the `final` series winner.
   - **Inner rounds for legacy completed seasons without bracket metadata (`bracketRound === null`, e.g., `2025-2026`, `2025-summer`):**
     - Sort `finalPlayoffGames` chronologically by `(date ASC, compareGamesChronological(a, b) ASC)` (reusing `compareGamesChronological` from `lib/format-time.ts`), breaking championship priority ties via `gameType === "championship"` (matching `lib/fetch-team-stats.ts:250`).
     - Group games by unordered team pair `(minSlug, maxSlug)` and identify the **Finals** matchup as the pair containing the last chronological game (or `gameType === "championship"` if present). Both teams get `makeFinals = 100`; the team with more wins in that matchup (tiebreak: winner of the final game) gets `winCup = 100` and sets `championSlug`.
     - For `makeSemis` (when `rounds` includes `makeSemis`): both Finalists + each Finalist's immediately preceding chronological playoff opponent (excluding the other Finalist) get `makeSemis = 100`.
2. **Active / Live Playoffs (`seasonStatus !== "completed"` and `playoffGames` contains recognized `bracketRound` + `seriesId` series):**
   - Build a canonical series map keyed by `seriesId` (`play-in`, `qf-a..d`, `sf-a`, `sf-b`, `final` — matching `generateBracket()` in `lib/schedule-utils.ts`).
   - For each series, scan **all games in that `seriesId`** (matching `lib/playoff-bracket-utils.ts:92-118`, because BASH's auto-advancement only populates Game 1 of `nextGameId` while Games 2–3 stay `"tbd"`) to collect up to 2 known non-`"tbd"` team indices (`sideA`, `sideB`), their finalized win counts (`winsA`, `winsB`), `winsNeeded`, and clinched winner (if `wins >= winsNeeded`).
   - Run `iterations` Monte Carlo bracket simulations using `bracketRand` (and per-iteration `theta` draws when `sampleStrengths === true`):
     - Within each iteration, realize a seed order from the locked regular-season tie blocks (`resolveFinalBlocksWithDrawLots(state)`, shuffling only within tied blocks).
     - Evaluate rounds in canonical order (`play-in` → `quarterfinal` → `semifinal` → `final`):
       - For each series, resolve any remaining `"tbd"` side from its canonical feeder (for downstream rounds: `play-in`/`qf-a..d` → `sf-a`/`sf-b` → `final`) or from the locked regular-season seed (for entry slots: e.g., `#1` in `sf-a`, `#2`/`#3` in `sf-b`, `#4`/`#5` in `play-in`/`qf-b`), ensuring a `"tbd"` side never duplicates the already-known side if one side is already populated.
       - Credit `semiHits` to the 4 realized semifinalists, `finalHits` to the 2 realized finalists, and `cupHits` to the simulated `final` winner (via `simSeries` starting from `(winsA, winsB)`).
   - If the `final` series is already clinched, set `championSlug` to its winner (its `winCup` naturally equals `100`).
3. **Unscheduled / Early-Ended Fallback (all other `remainingGames.length === 0` cases: e.g., `seasonStatus !== "completed"` before the Playoff Wizard has been run, playoff games lacking `bracketRound`/`seriesId`, or `endedEarly` completed seasons with `0` playoff games like `2019-2020`):**
   - Run `iterations` Monte Carlo simulations of the standard seeded bracket (from §4.4.A) using `bracketRand` and the locked regular-season seed blocks (shuffling within any exact draw-lots tie block) plus per-iteration `theta` draws when `sampleStrengths === true`.

#### C. `stateHash` Determinism Rule
- When `playoffGames` contains **zero** games with `status === "final"` or `status === "live"`, **do not** add anything to `sigParts` — preserving bit-identical baseline `stateHash` across all regular-season tests and existing snapshots.
- When at least one playoff game is `"final"` or `"live"`, append sorted `po:${g.id}:${g.awaySlug}@${g.homeSlug}:${g.status}:${g.awayScore ?? ""}-${g.homeScore ?? ""}` entries to `sigParts` so live playoff updates produce deterministic, cache-busting hashes.

---

### 4.5 Championship Wheel UI & URL Wiring

#### Visual Switcher & URL Contract (`PlayoffOddsView`, `PlayoffOddsPageClient`, `StandingsContent`)
In `PlayoffOddsView` (All-Teams view, where `<PlayoffOddsLeagueCharts />` currently mounts):
- Add props:
  - `initialChart?: PlayoffOddsChartView` (defaults to `"trends"`)
  - `onUrlStateChange?: (next: { mode: PlayoffOddsMode; team?: string; chart?: PlayoffOddsChartView }) => void`
- Maintain `const [chartView, setChartView] = useState<PlayoffOddsChartView>(initialChart)` synced with `initialChart` via `useEffect`.
- Render an accessible `role="tablist"` (`aria-label="League visualization"`) directly above the visualization with two tabs matching BASH's neutral segmented tab styling:
  1. **`Season Trends`** (default) → renders `<PlayoffOddsLeagueCharts />`
  2. **`Championship Wheel`** (2nd option) → renders `<PlayoffOddsWheel />`
- Support `ArrowLeft` / `ArrowRight` / `Home` / `End` keyboard navigation matching `PlayoffOddsTable` and `StandingsContent`.
- **URL sync rules (preserving `chart` across team/mode switches):**
  - Selecting a team (`?team=<slug>`) **preserves** `chart=wheel` in state and URL so returning to `All teams` lands right back on `Championship Wheel`.
  - **`components/playoff-odds-page-client.tsx`:** Parse `initialChart = parsePlayoffOddsChartView(searchParams.get("chart"))`, pass `initialChart={initialChart}`, and in `handleUrlStateChange` set `params.set("chart", "wheel")` when `next.chart === "wheel"` else `params.delete("chart")`.
  - **`components/standings-content.tsx`:**
    - Parse `paramChart = parsePlayoffOddsChartView(searchParams.get("chart"))` into `oddsChart` state, synced in both the `searchParams` `useEffect` and `onPopState` listener.
    - Pass `initialChart={oddsChart}` to `<PlayoffOddsView />`.
    - In `handleOddsUrlStateChange`, update `oddsChart` and set/delete `"chart"` (`"wheel"` vs omitted).
    - Delete `"chart"` alongside `"mode"` whenever switching away from `view === "odds"` (`handleViewChange` for `"standings"` and `"h2h"`, `handleSelectTeam`, and the H2H fallback `useEffect`). When entering `view === "odds"` in `handleViewChange`, re-apply `"chart=wheel"` if `oddsChart === "wheel"` else delete `"chart"`.
- **Client-side What-If pass-through (`PlayoffOddsView`):**
  - Forward `playoffGames: baselineSnapshot.playoffGames` into the client-side `computePlayoffOdds()` call inside `activeSnapshot`'s `useMemo`, so What-If re-simulations preserve scheduled series lengths.
  - Pass `baselineTeamOrder?: string[]` (the baseline snapshot's clock-ordered team slugs) into `<PlayoffOddsWheel />` so slices morph in place during What-If instead of reshuffling clockwise positions.

#### Responsive Container & Companion Breakdown (`components/playoff-odds-wheel.tsx`)
Inside `<PlayoffOddsWheel />` (`rounded-lg border border-border/60 bg-card p-3 sm:p-4`):
- **Legacy / empty-snapshot guard:** If `!snapshot.playoffRounds || snapshot.playoffRounds.length === 0` or every round's summed `roundPcts` is `<= 0`, render a clean empty-state card (`"Championship wheel is unavailable for this season snapshot."`) with zero division-by-zero or `NaN` SVG paths.
- **Desktop (`lg+`):** Clean 2-column layout (`grid lg:grid-cols-[minmax(0,1fr)_260px] items-center gap-4`):
  - **Left:** Centered responsive `<svg viewBox="0 0 720 720" className="mx-auto w-full max-w-[540px] h-auto select-none">`.
  - **Right:** Compact **Round-by-Round Panel**:
    - When a team is hovered/focused: shows that team's logo, name, record, full round-by-round odds list (`Make Playoffs`, `Make Semis`, `Make Finals`, `Win Cup`) with 95% MC margin footnote, and `"View team breakdown →"` button.
    - When no team is focused: clean ranked list of all teams showing logo, name, and `Win Cup %` (hovering a row highlights the team across all rings; clicking opens `TeamOddsPanel`).
- **Mobile / Tablet (`< lg`):**
  - Full-width responsive `<svg viewBox="0 0 720 720">` scaling smoothly down to `340px` with zero clipping or horizontal scroll.
  - Skips verbose team-name buttons in favor of a compact **logo-only selector** directly beneath the wheel; tapping a logo or slice opens a single-row **horizontal playoff path stepper** (`Playoffs › Semis › Finals › Cup`) with a `×` close button and `"View team"` link.

#### SVG Concentric Geometry & MoneyPuck Visual DNA
- **Center `(360, 360)`**, `rOuter = 252`, `rCenterHole = 52`, `ringGap = 2.5`:
  - Ring band thickness divides `(rOuter - rCenterHole - (R - 1) * ringGap)` evenly across `R` rings (`2..4` rings), yielding crisp `~48px` bands for 4 rings and `~65px` bands for 3 rings.
- **Team clockwise ordering (starting at 12 o'clock / `-90°`):**
  - Default order: **`winCupPct` desc → `playoffPct` desc → `avgSeed` asc → `currentRank` asc**.
  - When `baselineTeamOrder` is provided (What-If active), preserve that clockwise order so slices grow/shrink in place.
- **Per-ring slice sweep normalization:**
  - Within each ring `r`, compute `total = sum(team.roundPcts?.[r.key] ?? 0)`. If `total <= 0`, skip drawing slices for that ring.
  - Each team with `pct > 0` receives angular sweep `sweep = (pct / total) * 360°`.
  - Special-case `sweep >= 359.99°` (e.g., clinched `100%` champion in `Win Cup`): draw a complete annular ring using two `180°` SVG arcs so the path never degenerates.
- **Outer-to-inner color brightness progression (MoneyPuck signature look):**
  - Start from `baseHex = resolveTeamColor(team.slug, snapshot.teamColors)` (`lib/chart-colors.ts`).
  - `getRingSliceColors(baseHex, ringIndex, ringCount)`:
    - Progression `t = ringCount > 1 ? ringIndex / (ringCount - 1) : 1` (`0` = outermost ring, `1` = innermost `Win Cup` ring).
    - **Standard / saturated colors** (`L <= 0.45`): blend outermost ring `38%` toward deep slate (`#0f172a`), stepping linearly to `100%` vivid `baseHex` on the innermost ring.
    - **Very light team colors** (`L > 0.45`, e.g., Yetis `#D3D3D3`, Roadrunners `#F9FAFB`, Loons `#E5D500`, Lazy Skater Dangle `#EBEBEB`): darken outer rings slightly more into readable mid-tones stepping brighter inward, and add a subtle `1px` `rgba(15, 23, 42, 0.14)` slice stroke so edges stay crisp on the light card surface.
    - **Text contrast:** Auto-select `#111827` vs `#ffffff` per slice using WCAG relative luminance of that ring's actual fill (`L > 0.24 ? "#111827" : "#ffffff"`, raised slightly above the `0.179` WCAG crossover so bold reds like `#F11616` keep crisp white text).
- **Dynamic 12 o'clock ring labels (zero text-over-number collisions):**
  - Render each ring's title (`Make Playoffs`, `Make Semis`, `Make Finals`, `Win Cup`) at 12 o'clock (`x = 360`, `y = 360 - ringMidR`) inside a compact high-contrast neutral pill (`rgba(15, 23, 42, 0.78)` with white `11px` semi-bold text, `pointer-events="none"`).
  - Compute each ring's exact 12 o'clock avoidance half-angle dynamically: `avoidHalfDeg = Math.asin(Math.min(0.95, pillHalfWidth / ringMidR)) * (180 / Math.PI) + 4` (so the inner `"Win Cup"` ring clears `±27°` while the outer `"Make Playoffs"` ring only clears `±14°`).
  - If a slice overlaps the ring's `±avoidHalfDeg` zone at 12 o'clock, place its percentage label centered in the larger unobstructed angular interval of that slice; hide the inline label only if the largest unobstructed span is `< 15°`.
  - Inline slice percentage formatting: `pct >= 99.95 ? "100%"`, `pct < 0.1 ? "<0.1%"`, else `${pct.toFixed(1)}%` for spans `>= 24°` and `${Math.round(pct)}%` for `15°–24°`.
- **Perimeter team logos & leader ticks:**
  - Every team with `outerRingPct > 0` receives a circular team logo badge at `rLogo = 304` along its outer-ring midpoint angle, connected to `rOuter + 2` by a subtle radial tick line. (Eliminated `0%` teams are listed cleanly in the side panel with `0%`, matching MoneyPuck.)
  - Run a lightweight angular repulsion pass (`minSeparation = 18°`) on logo positions so adjacent low-odds teams never overlap; the leader tick connects cleanly from the slice midpoint on `rOuter + 2` to the adjusted logo position.
  - Render team logos via `getTeamLogoUrl(slug, snapshot.seasonId)` + `getOptimizedLogoUrl(url, 48)` inside SVG `<image>` (with white circular backdrop for transparent logos like Yetis, matching `TeamLogo`, and a clean monogram circle fallback if missing/failed).
- **Center hole (`r = 52`):**
  - Default (no team highlighted): Crisp vector **Trophy** icon with `"BASH Cup"` (Fall) / `"Summer Cup"` (Summer) micro-label — or the winning team's logo + `"Champion"` if `snapshot.championSlug` is set.
  - Highlighted team: Displays that team's logo + bold `winCupPct` (`"27.3%"` / `"Win Cup"`) right in the center.
- **Synchronized interactions, floating callouts, SVG export & accessibility:**
  - Hovering/focusing any slice, logo, or summary row calls `onHighlight(team.slug)` → highlights that team across **all rings simultaneously** via borderless dimming (other teams' slices dim to `opacity: 0.28`, with no heavy black hover stroke) and highlights the matching row in `PlayoffOddsTable` below.
  - Hovering or keyboard-focusing a slice displays a floating MoneyPuck-style slice callout (`w-max`, automatically flipping below near the top edge, dismissed on global `Escape` or `pointercancel` / touch end) showing the team name, round label, exact percentage, and 95% MC margin.
  - Clicking a slice/logo on mouse calls `onSelectTeam(team.slug)` to drill into `TeamOddsPanel`. On touch (`pointerType === "touch"`), tapping toggles highlight so mobile users can inspect the team's horizontal playoff path stepper without accidentally navigating away; a `"View team"` button opens `TeamOddsPanel`.
  - A compact **`PNG`** download button off to the side rasterizes a self-contained SVG (computed sRGB hex colors, inlined PNG team logos, bottom-right BASH crest, and bottom-left `Data as of: Week N` + creation date stamp) onto a `1440×1440` (2× Retina) `<canvas>` for social and messaging apps.
  - Uses `<svg role="group">` with `:focus-visible` outlines on interactive slices/logos and respects `prefers-reduced-motion` (disabling opacity/fill CSS transitions under reduced motion).

### 4.6 `PlayoffOddsTable` Summary Column (`components/playoff-odds-table.tsx`)

Per user direction, add **only** **`Cup %`** inside the existing **Summary** column group (no `Semis %` or `Finals %` columns):
- Add `"winCupPct"` to `SortKey` (default sort direction: `"desc"`, tiebreaking by `playoffPct` desc → `avgSeed` asc → `currentRank` asc).
- Update Summary group header `colSpan`:
  - Mobile (`mobileGroup === "details"`, `< sm`): `colSpan={5}` (`Cup %`, `Avg Seed`, `Att`, `Str`, `RPI`)
  - Desktop (`md+` / `sm+` details): `colSpan={6}` (`Cup %`, `Avg Seed`, `Att`, `Str`, `Full Str`, `RPI`)
- Place **`Cup %`** as the **first column** of the `Summary` group (visible on `mobileGroup === "details"` and `hidden md:table-cell` matching `Avg Seed`), with sortable header button `"Cup %"` and tooltip `"Projected probability of winning the championship"`.
- Cell rendering (`cupPct = row.winCupPct ?? 0`):
  - If `snapshot.championSlug === row.slug` (decided champion): emerald pill `"Won"` (`bg-emerald-500/15 text-emerald-700 font-semibold`)
  - Else if `row.winCupPct === undefined || cupPct <= 0`: `"—"` (`text-muted-foreground/35`)
  - Else if `cupPct < 0.1`: `"<0.1%"`
  - Else: `${cupPct.toFixed(1)}%` (`font-semibold tabular-nums text-foreground`), wrapped in Radix `Tooltip` showing exact precision (`formatSeedTooltipPct(cupPct)`) + 95% MC margin (`±X.X · Win Championship`).

### 4.7 Methodology Disclosure, Full Methodology Guide & PRD/TDD Updates

1. **`components/playoff-odds-methodology.tsx`:**
   - Add a concise bullet under **BASH rules & calibration** documenting postseason bracket simulation (Rule 411(b) sudden-death playoff OT with no shootouts, zero home-rink advantage, Fall 1-game Play-In + Best-of-3 Semis/Finals via $P_{\text{Bo3}} = p^2(3 - 2p)$ vs. Summer single-elimination, live/completed playoff series handling, and empirical 285-game BASH playoff accuracy: 62.2% Fall / 61.9% Summer).
   - Credit MoneyPuck (`moneypuck.com`) alongside Ken Roberts / Alan Ryder / Tom Tippett for the concentric Championship Wheel visual inspiration.
2. **`app/about/playoff-odd-calculations/page.tsx`:**
   - Add a dedicated numbered section (**Postseason Bracket Simulation & Championship Wheel**) with:
     - Exact formulas (`FormulaCard`) for single-game playoff Log5 win probability (`HFA = 0.50`, no shootouts) and Best-of-3 series win probability $P_{\text{Bo3}}(p) = p^2(3 - 2p)$ (plus partial-series continuation for live playoffs).
     - **Empirical BASH Playoff Evaluation Table** across **285 historical decisive non-forfeit BASH playoff games** (**188 Fall across 25 seasons** + **97 Summer across 26 seasons**):
       - Scoring & OT tightening: Fall `5.94` goals/game (`13.8%` OT) vs. `~7.5` reg season; Summer `10.15` goals/game (`14.4%` OT) vs. `~12.3` reg season.
       - Playoff attendance surge: Fall `13.41` dressed/team vs. `11.09` reg season (`+2.32`); Summer `10.40` vs. `8.77` (`+1.63`).
       - Zero home-rink edge confirmed (`51.6%` Fall / `51.5%` Summer home wins vs. `59.6%` / `62.9%` higher-seed game win rate).
       - 4-model out-of-sample playoff game accuracy & Brier/Log-Loss:
         - **Fall (`n = 188`):** `BASH Weighted` `62.2%` (`0.23618` Brier), `BASH Full-Strength Adj` `61.7%` (`0.23328` Brier — improving Brier/Log-Loss because playoff attendance levels out at `13.4` players!), `SCS Classic` `60.1%` (`0.23112`), `50/50` `50.0%` (`0.25000`).
         - **Summer (`n = 97`):** `BASH Weighted` `61.9%` (`0.22693` Brier, best across all metrics), `BASH Full-Strength Adj` `61.9%` (`0.23092`), `SCS Classic` `59.8%` (`0.23319`), `50/50` `50.0%` (`0.25000`).
       - Top-seed championship rate: **`52.0%`** in Fall Bo3 (`13/25` seasons) vs. **`42.3%`** in Summer single-elimination (`11/26` seasons).
     - Explain isolated PRNG seeding (`bracketRand`) and Championship Wheel normalization (including Summer's intentional 100% outer `Make Playoffs` ring).
     - Update the Table of Contents, Workflow steps (`Step 04`), and References (adding MoneyPuck's playoff predictions chart credit).
3. **Existing PRDs & TDD (`docs/prd-playoff-odds.md`, `docs/tdd-playoff-odds.md`):**
   - Update `docs/prd-playoff-odds.md`: link this design doc, move Playoff Bracket / Championship Odds out of Non-Goals into Implemented Goals, document the `Season Trends | Championship Wheel` switcher, Summer's 100% `Make Playoffs` ring, and the `Cup %` Summary column.
   - Update `docs/tdd-playoff-odds.md`: document `PlayoffBracketGame`, `PlayoffRoundDescriptor`, `roundPcts` / `winCupPct`, `bracketRand` isolation, live/completed playoff resolution, `v7` cache keys, and the pure-SVG `PlayoffOddsWheel` architecture.

---

## 5. Calls Made by Designer (for User Verification)

The following technical/UX calls were settled in this spec — let me know if you want any of them changed:
1. **Pure single-SVG component (no new dependencies):** Built with lightweight polar trigonometry inside one responsive `<svg viewBox="0 0 720 720">` rather than adding amCharts/D3 or fighting Recharts `<Pie>`.
2. **PRNG isolation:** Postseason bracket rolls use a dedicated deterministic PRNG stream (`seed ^ 0x9e3779b9`) so existing regular-season probabilities, Big Games, and baseline `stateHash` remain bit-for-bit identical.
3. **3-decimal storage for `roundPcts` & `winCupPct`:** Matches `seedPcts` so alive longshots (`0.01%–0.04%`) display honestly as `<0.1%` instead of rounding to `"—"`.
4. **Baseline-anchored clock order in What-If mode:** Teams order clockwise by `Win Cup %` descending (then `Playoff %` / `Avg Seed`), and hold their baseline clock positions while What-If picks are active so slices grow/shrink in place instead of jumping around.
5. **URL persistence (`?chart=wheel`):** Switching to `Championship Wheel` updates the URL shallowly via `replaceState` (omitted for default `Season Trends`, preserved when inspecting a team, and cleared when leaving Playoff Odds in `/standings`).
6. **Live & completed postseason awareness:** Active playoff games update the wheel round-by-round, completed seasons show the true final bracket outcome (`100%` / `0%` and `"Won"` pill in `Cup %`), and early-ended seasons with `0` playoff games (like `2019-2020`) display simulated hypothetical Cup odds.
7. **Dynamic 12 o'clock pill avoidance:** Keeps MoneyPuck's iconic vertical stack of ring titles down the 12 o'clock axis while dynamically nudging nearby slice percentages so text never overlaps.

---

## 6. Verification Plan

1. **Simulator Unit Tests (`lib/__tests__/playoff-odds.test.ts`):**
   - Probability conservation invariants across every format:
     - 7-team Fall (5 spots): `sum(makePlayoffs) ≈ 500%`, `sum(makeSemis) ≈ 400%`, `sum(makeFinals) ≈ 200%`, `sum(winCup) ≈ 100%`, and monotonicity (`makePlayoffs >= makeSemis >= makeFinals >= winCup`) for every team.
     - 6-team Fall (4 spots): 3 rings (`makePlayoffs`, `makeFinals`, `winCup`), sums `400% / 200% / 100%`.
     - 6-team Summer (all-in): 4 rings **including `makePlayoffs`** (`100%` every team, sum `600%`), `makeSemis` (`400%`), `makeFinals` (`200%`), `winCup` (`100%`).
     - 5-team Summer, 4-team Summer, and 0-game empty season (`playoffRounds: []`).
   - Zero regression on existing regular-season `playoffPct`, `seedPcts`, `stateHash`, and 2018–2019 SCS parity tests (verified via isolated `bracketRand`).
   - Live in-progress playoffs (e.g., team up `1–0` in Bo3 Semifinal has higher `makeFinals` than `0–1` opponent; Game-1-only populated `sf-a` with Games 2–3 `"tbd"` resolves cleanly; eliminated Play-In loser has `0%` in inner rings).
   - Completed seasons with bracket metadata (`2026-summer` shape) and legacy completed seasons without bracket metadata (`2025-2026` / `2025-summer` shape, including same-day time-ordered Summer finals) resolve exact `100%` champion & finalists while maintaining `sum(makePlayoffs) === slots * 100`.
   - What-If outcome locks and What-If Attendance overrides shift `winCupPct` and `roundPcts` deterministically.
2. **Fetch & Cache Tests (`tests/fetch-playoff-odds-attendance.test.ts`):**
   - `fetchPlayoffOdds()` remains a single 3-query `Promise.all` wave, retains `"tbd"` scheduled playoff games for series-length inference while excluding `seed-*`, and passes normalized `playoffGames` into `computePlayoffOdds()`.
3. **UI & Accessibility Tests (`tests/playoff-odds-ui.test.tsx`):**
   - `Season Trends` is active by default; switching to `Championship Wheel` renders the SVG rings, team logos, and round breakdown, syncs `?chart=wheel` via `replaceState`, preserves `?chart=wheel` across team drill-down, and cleans up `"chart"` when leaving Playoff Odds on `/standings`.
   - Summer season wheel includes the `Make Playoffs` outer ring with `100%` for all teams.
   - Hovering/focusing a team highlights across rings and syncs with `PlayoffOddsTable`; clicking drills into `TeamOddsPanel`.
   - `PlayoffOddsTable` renders the sortable `Cup %` column inside Summary (and does **not** render `Semis %` or `Finals %` columns), handles `"Won"` champion pill, `"<0.1%"` for tiny odds, `"—"` for `0%`, and gracefully handles legacy snapshots missing `winCupPct` / `roundPcts` / `playoffRounds`.
4. **Build, Lint & Visual Verification:**
   - `pnpm test:run --maxWorkers=4`, `pnpm lint`, `pnpm typecheck`, and `pnpm build`.
   - Visual verification on desktop (`1280px`) and mobile (`390px`) viewports against both a Fall season (`bash-2026-2027`) and a Summer season (`2026-summer`).
