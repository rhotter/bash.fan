# Playoff Odds Championship Wheel & Postseason Simulation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Note: Follow the workspace global rule — **never run `git commit`** unless the user explicitly instructs you to commit.

**Goal:** Add postseason bracket simulation, a responsive MoneyPuck-inspired concentric Championship Wheel (as the 2nd option behind Season Trends), a sortable `Cup %` column in `PlayoffOddsTable`'s Summary section, empirical playoff methodology statistics, and updated PRD/TDD docs.

**Architecture:** Extend `lib/playoff-odds.ts` with an isolated deterministic PRNG stream (`bracketRand`) that plays out BASH Fall and Summer brackets inside the existing 100k server / 20k client What-If simulation loop (plus live and completed playoff resolution), feeding a single dependency-free `<svg viewBox="0 0 720 720">` component (`components/playoff-odds-wheel.tsx`) backed by pure geometry helpers (`lib/playoff-wheel-geometry.ts`).

**Tech Stack:** Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS v4, Drizzle ORM (`neon-http`), Radix UI Tooltip, Vitest + jsdom, Oxlint.

**Spec:** [docs/superpowers/specs/2026-11-29-playoff-odds-wheel-design.md](../specs/2026-11-29-playoff-odds-wheel-design.md)

## Global Constraints

- **Worktree:** All edits happen in `/Users/christorres/Desktop/bash/.worktrees/playoff-odds-wheel` on branch `feat/playoff-odds-wheel`.
- **No automatic git commits:** Leave all changes uncommitted in the working tree for user review.
- **No new npm dependencies:** Pure React + inline SVG math; do not install D3, amCharts, Highcharts, or Plotly.
- **Zero extra `neon-http` DB round-trips:** Reuse the existing 3-query `Promise.all` wave in `lib/fetch-playoff-odds.ts` (no sequential `await` queries, no `db.transaction()`).
- **Zero regular-season Monte Carlo drift:** Postseason simulation uses `bracketRand = createPrng((seed ^ 0x9e3779b9) >>> 0)` and never consumes from the regular-season `rand` stream; baseline `stateHash` must remain bit-identical when no playoff games are `final` or `live`.
- **Summer League `Make Playoffs` ring:** Always keep the outer `Make Playoffs` ring (`100%` per team, equal slices) on Summer seasons.
- **Table constraint:** Add **only** `Cup %` inside `PlayoffOddsTable`'s Summary group — do not add `Semis %` or `Finals %` columns to the table.
- **Visual switcher default:** `Season Trends` is the 1st/default tab; `Championship Wheel` is the 2nd option (URL param `?chart=wheel`, omitted for default `"trends"`).
- **Precision:** Store `roundPcts` and `winCupPct` via `round3` (matching `seedPcts`) so alive `<0.1%` longshots render as `"<0.1%"` instead of rounding down to `"—"`.
- **Style guide:** Neutral theme tokens (`text-foreground`, `text-muted-foreground`, `bg-card`, `bg-muted`, `border-border`) first; avoid all-caps section titles; WCAG AA contrast on all slice labels.

## Review Focus

1. **Clinched `100%` champion ring degenerating in SVG arc math:** When a single team owns `100%` of `Win Cup` (completed season or clinched Final), a naïve SVG `A` arc from `0°` to `360°` has identical start/end points and disappears; pinned by full-circle dual-arc tests in Task 3.
2. **Legacy completed seasons with same-day Summer playoff rounds (`2025-summer` shape):** Sorting solely by `date` and string `id` misidentifies the Final vs. Quarterfinals when all 5 games share one calendar date; pinned by same-day time-ordered reconstruction test in Task 2.
3. **Auto-advanced Bo3 series where Game 1 has a resolved team and Games 2–3 still say `"tbd"`:** Reading only Game 1 or dropping `"tbd"` rows via `isLegacyTeamSlug` breaks series-length inference or duplicates the known team; pinned by partial-TBD live-playoff tests in Task 2.
4. **Alive `<0.1%` Cup longshot displaying as `"—"`:** Rounding `winCupPct` with `round1` collapses `0.03%` to `0`; pinned by `round3` storage + `<0.1%` UI rendering test in Tasks 1 & 4.
5. **Stale `?chart=wheel` leaking across `/standings` tabs or breaking legacy snapshots without `playoffRounds`:** Leaving Playoff Odds for Standings/H2H must strip `chart`, while pre-v7 snapshots lacking `playoffRounds`/`roundPcts`/`winCupPct` must render safely without `NaN` or division by zero; pinned by URL cleanup and legacy-hydration UI tests in Task 4.

---

## File Structure Map

| File | Responsibility |
| --- | --- |
| `lib/playoff-odds-types.ts` | Add `PlayoffOddsChartView`, `parsePlayoffOddsChartView`, `PlayoffRoundKey`, `PlayoffRoundDescriptor`, `PlayoffBracketGame`, and optional round/cup/champion fields on `TeamOddsRow` & `PlayoffOddsSnapshot`. |
| `lib/playoff-odds.ts` | Add `resolveBracketPlan()`, `simSeries()`, hot-loop `bracketRand` bracket simulator, completed-season (metadata + legacy) & live-playoff resolution, and conditional playoff `stateHash`. |
| `lib/fetch-playoff-odds.ts` | Select `g.bracket_round`, `g.series_id`, `g.series_game_number` in existing schedule query; collect `playoffGames` (keeping `"tbd"`, excluding `seed-*`) and pass to `computePlayoffOdds()`. |
| `lib/cached-page-data.ts` | Bump `unstable_cache` keys `playoff-odds-active-v6` / `playoff-odds-completed-v6` → `v7`. |
| `lib/playoff-wheel-geometry.ts` | Pure SVG math & styling helpers: polar/annular arc paths (including `360°` dual-arc), outer-to-inner color shading & contrast text selection, dynamic 12 o'clock pill avoidance, logo angular repulsion, and inline percentage formatting. |
| `components/playoff-odds-wheel.tsx` | Responsive single-SVG `<svg viewBox="0 0 720 720">` Championship Wheel with desktop side breakdown, mobile focus strip, orbiting logos, center trophy/champion/hover readout, and synchronized hover/click handlers. |
| `components/playoff-odds-view.tsx` | Add `Season Trends` (default) / `Championship Wheel` tablist switcher, `initialChart` prop, extended `onUrlStateChange`, What-If `playoffGames` pass-through, and `baselineTeamOrder`. |
| `components/playoff-odds-page-client.tsx` | Parse `chart` search param and sync `?chart=wheel` via `replaceState`. |
| `components/standings-content.tsx` | Sync `oddsChart` with `searchParams` & `popstate`, pass `initialChart` to `PlayoffOddsView`, and delete `chart` when leaving `view=odds`. |
| `components/playoff-odds-table.tsx` | Add sortable `Cup %` column as the first column of the `Summary` group (`colSpan` 5 mobile / 6 desktop), `"Won"` pill, `"<0.1%"`, `"—"`, and MC margin tooltip. |
| `components/playoff-odds-methodology.tsx` | Add concise postseason bracket simulation bullet + MoneyPuck wheel credit. |
| `app/about/playoff-odd-calculations/page.tsx` | Add numbered section covering postseason Log5/Bo3 equations, 285-game empirical BASH playoff evaluation table, attendance surge & top-seed Cup stats, isolated `bracketRand`, Championship Wheel, and MoneyPuck reference. |
| `docs/prd-playoff-odds.md`, `docs/tdd-playoff-odds.md` | Update PRD & TDD to reflect implemented postseason simulation, Championship Wheel, Summer `Make Playoffs` ring, `Cup %` Summary column, and `v7` cache keys. |

---

### Task 1: Postseason Types, Bracket Planner & Active-Season Bracket Simulation

**Files:**
- Modify: `lib/playoff-odds-types.ts:1-265`
- Modify: `lib/playoff-odds.ts:1-265, 1533-2016, 2579-2836`
- Test: `lib/__tests__/playoff-odds.test.ts`

**Interfaces:**
- Consumes: Existing `PlayoffFormat`, `PlayoffOddsMode`, `SeasonKind`, `log5`, `createPrng`, `rankTeamsRule213`, `round3` in `lib/playoff-odds.ts`; `normalizeRound` in `lib/playoff-bracket-utils.ts`.
- Produces:
  - In `lib/playoff-odds-types.ts`:
    - `export type PlayoffOddsChartView = "trends" | "wheel"`
    - `export function parsePlayoffOddsChartView(value: string | null | undefined): PlayoffOddsChartView`
    - `export type PlayoffRoundKey = "makePlayoffs" | "makeSemis" | "makeFinals" | "winCup"`
    - `export interface PlayoffRoundDescriptor { key: PlayoffRoundKey; label: string; shortLabel: string; slots: number }`
    - `export interface PlayoffBracketGame { id: string; date: string; time?: string; awaySlug: string; homeSlug: string; awayScore: number | null; homeScore: number | null; status: "final" | "upcoming" | "live"; gameType?: string | null; bracketRound: string | null; seriesId: string | null; seriesGameNumber: number | null }`
    - `TeamOddsRow.roundPcts?: Partial<Record<PlayoffRoundKey, number>>` and `TeamOddsRow.winCupPct?: number`
    - `PlayoffOddsSnapshot.playoffRounds?: PlayoffRoundDescriptor[]`, `playoffGames?: PlayoffBracketGame[]`, `championSlug?: string | null`
  - In `lib/playoff-odds.ts`:
    - `export interface ResolvedBracketPlan { rounds: PlayoffRoundDescriptor[]; playInWinsNeeded: number; qfWinsNeeded: number; semiWinsNeeded: number; finalWinsNeeded: number }`
    - `export function resolveBracketPlan(format: PlayoffFormat, seasonType: SeasonKind, playoffGames?: PlayoffBracketGame[]): ResolvedBracketPlan`
    - `ComputePlayoffOddsOptions.playoffGames?: PlayoffBracketGame[]`

- [ ] **Step 1: Write failing unit tests for `resolveBracketPlan` and active-season bracket simulation**

Append a new `describe("postseason bracket simulation & round odds", ...)` block to `lib/__tests__/playoff-odds.test.ts` covering:
1. `resolveBracketPlan` for 7-team Fall (4 rings: `makePlayoffs[5]`, `makeSemis[4]`, `makeFinals[2]`, `winCup[1]`; winsNeeded `1 / 1 / 2 / 2`), 6-team Fall (3 rings: `makePlayoffs[4]`, `makeFinals[2]`, `winCup[1]`), 6-team Summer (4 rings including `makePlayoffs[6]`, `makeSemis[4]`, `makeFinals[2]`, `winCup[1]`; winsNeeded `1 / 1 / 1 / 1`), 5-team Summer (4 rings), 4-team Summer (3 rings including `makePlayoffs[4]`), and 0-game empty format (`rounds: []`).
2. Series-length inference from scheduled `"tbd"` `playoffGames` using `Math.max(gameCount, maxSeriesGameNumber)`, while keeping Fall Bo3 default (`2`) if only 1 upcoming Game-1 row exists with 0 final games.
3. Active 7-team Fall simulation (`iterations: 10_000`):
   - `sum(roundPcts.makePlayoffs)` within `[499, 501]`, `sum(makeSemis)` within `[399, 401]`, `sum(makeFinals)` within `[199, 201]`, `sum(winCup)` within `[99.5, 100.5]`.
   - Monotonicity per team: `makePlayoffs >= makeSemis >= makeFinals >= winCup`, `winCupPct === roundPcts.winCup`.
   - Strongest team has higher `winCupPct` than weakest team; Bo3 amplifies favorite over single-elim (`winCupPct` spread in Fall > Summer given identical strengths/5-team schedule, or 50/50 gives ~equal `winCupPct` for symmetric schedule).
4. Active 6-team Summer simulation (`iterations: 10_000`):
   - `playoffRounds[0].key === "makePlayoffs"` and **every** team has `roundPcts.makePlayoffs === 100` (Summer League running joke!).
   - `sum(makeSemis)` ≈ `400`, `sum(makeFinals)` ≈ `200`, `sum(winCup)` ≈ `100`, and top teams have higher `makeSemis` (reflecting #1/#2 direct byes).
5. `round3` precision check: create a heavily lopsided 7-team Fall season so a bottom team has non-zero `< 0.1%` Cup odds (or assert `winCupPct` retains up to 3 decimal places when hits are between `1` and `99` out of `100_000`, so `0 < winCupPct < 0.1` is representable).
6. PRNG isolation / zero regression: running `computePlayoffOdds` with identical regular-season games produces the exact same `stateHash`, `playoffPct`, `seedPcts`, and `avgSeed` regardless of whether upcoming placeholder `playoffGames` are passed.
7. What-If reactivity: locking an upcoming game outcome or applying a What-If Attendance override deterministically shifts `winCupPct` and `roundPcts`.

- [ ] **Step 2: Run the new tests to verify they fail**

Run: `cd /Users/christorres/Desktop/bash/.worktrees/playoff-odds-wheel && npx vitest run lib/__tests__/playoff-odds.test.ts -t "postseason bracket simulation"`
Expected: FAIL (`resolveBracketPlan` not exported / `playoffRounds` undefined).

- [ ] **Step 3: Add types to `lib/playoff-odds-types.ts`**

Add `PlayoffOddsChartView`, `parsePlayoffOddsChartView`, `PlayoffRoundKey`, `PlayoffRoundDescriptor`, `PlayoffBracketGame`, and the optional fields on `TeamOddsRow` (`roundPcts`, `winCupPct`) and `PlayoffOddsSnapshot` (`playoffRounds`, `playoffGames`, `championSlug`).

- [ ] **Step 4: Implement `resolveBracketPlan()`, `simSeries()`, and hot-loop `bracketRand` simulation in `lib/playoff-odds.ts`**

- Implement `resolveBracketPlan(format, seasonType, playoffGames)` per Spec §4.3 (0-game guard, Summer `makePlayoffs` ring preserved, Fall Bo3 / Summer Bo1 defaults, `Math.max(gameCount, maxSeriesGameNumber)` inference with Fall single-upcoming-game guard).
- Implement zero-allocation `simSeries(teamA, teamB, winsNeeded, teamStrength, rng, winsA = 0, winsB = 0)` using `log5` (fast paths for `winsNeeded === 1` and `winsNeeded === 2` via `pA * pA * (3 - 2 * pA)` when `winsA === 0 && winsB === 0`, general loop for partial series).
- Implement `simulateSeededBracket(order, playoffSpots, plan, teamStrength, rng, semiHits, finalHits, cupHits)` covering `playoffSpots` `2..8` per Spec §4.4.A.
- Wire into `runCoreSimulation` with `trackBracket: boolean` (`true` on main simulation, `false` in `buildTimeline()` and tail probes) and isolated `const bracketRand = createPrng((seed ^ 0x9e3779b9) >>> 0)`.
- Populate `roundPcts` (using `round3`) and `winCupPct` on each `TeamOddsRow`, and `playoffRounds` & `playoffGames` on `PlayoffOddsSnapshot`.
- Forward `playoffGames` on `ComputePlayoffOddsOptions`.

- [ ] **Step 5: Run full `lib/__tests__/playoff-odds.test.ts` to verify all new and existing tests pass**

Run: `cd /Users/christorres/Desktop/bash/.worktrees/playoff-odds-wheel && npx vitest run lib/__tests__/playoff-odds.test.ts`
Expected: PASS (all existing SCS parity / attendance / tiebreaker tests + all new bracket simulation tests pass with zero regular-season drift).

---

### Task 2: Live Playoffs, Completed Historical Playoffs & Data Fetching/Cache Keys

**Files:**
- Modify: `lib/playoff-odds.ts` (completed-regular-season fast path + `stateHash` playoff hashing)
- Modify: `lib/fetch-playoff-odds.ts:13-199`
- Modify: `lib/cached-page-data.ts:34-49`
- Test: `lib/__tests__/playoff-odds.test.ts`
- Test: `tests/fetch-playoff-odds-attendance.test.ts`

**Interfaces:**
- Consumes: `PlayoffBracketGame`, `ResolvedBracketPlan`, `resolveBracketPlan`, `simSeries` from Task 1; `normalizeRound` from `lib/playoff-bracket-utils.ts`; `compareGamesChronological` from `lib/format-time.ts`.
- Produces:
  - Completed-regular-season resolution in `computePlayoffOdds()` covering all 3 Spec §4.4.B branches (modern & legacy historical completed seasons, active/live playoffs with partial Bo3 scores & Game-1-only resolved `"tbd"` series, and unscheduled/early-ended fallback) + `championSlug` populated when decided.
  - `fetchPlayoffOdds()` returning populated `playoffGames` (retaining `"tbd"`, excluding `seed-*`) within its existing 3-query `Promise.all` wave.
  - Updated cache keys `"playoff-odds-active-v7"` and `"playoff-odds-completed-v7"` in `lib/cached-page-data.ts`.

- [ ] **Step 1: Write failing unit tests for live playoffs, completed historical playoffs, and `fetchPlayoffOdds` playoff game extraction**

In `lib/__tests__/playoff-odds.test.ts`, add tests covering:
1. **Modern completed season with bracket metadata (`2026-summer` shape — 6 teams, QF + SF + Final all `final`):**
   - `makePlayoffs = 100` for all 6 Summer teams, `makeSemis = 100` for the 4 SF participants (`0` for QF losers), `makeFinals = 100` for the 2 finalists, `winCup = 100` for the champion (`snapshot.championSlug === championSlug`), and `sum(roundPcts[k]) === slots * 100` for every ring.
2. **Legacy completed Fall season without bracket metadata (`2025-2026` shape — 7 teams, 5 playoff teams, Play-In + 2 Bo3 Semis + Bo3 Final, `bracketRound: null`):**
   - Exact `100%` for the 5 playoff participants (strictly actual participants, preserving `sum(makePlayoffs) === 500` even if regular-season standings differed), 4 semifinalists (`sum === 400`), 2 finalists (`sum === 200`), and 1 champion (`sum === 100`, `championSlug` set).
3. **Legacy completed Summer season with same-day single-elim rounds (`2025-summer` shape — 6 teams, all 5 games on one date distinguished by `time`, e.g., `9:00am`, `10:00am`, `11:00am`, `12:00pm`, `1:00pm`, with `gameType: "regular"` and `bracketRound: null`):**
   - Correctly identifies the `1:00pm` game as the Final (not string-ID-sorted `g9` vs `g10`), assigns `winCup = 100` to the `1:00pm` winner, `makeFinals = 100` to its two participants, `makeSemis = 100` to the 4 semifinalists, and `makePlayoffs = 100` to all 6 teams.
4. **Live in-progress Fall playoffs (`seasonStatus: "active"`, `gamesRemaining: 0`, Play-In final + `sf-a` Game 1 final where Team A leads 1–0 while Games 2–3 still have `"tbd"` on one side):**
   - Play-In loser has `makePlayoffs = 100` and `makeSemis = 0`, `makeFinals = 0`, `winCup = 0`.
   - `sf-a` Game 1 winner (1–0 lead in Bo3) has strictly higher `makeFinals` than its 0–1 opponent (e.g., ~75% in 50/50 mode instead of 50%).
   - `stateHash` changes when a playoff game flips from `upcoming` to `final`, while remaining unchanged when all playoff games are `upcoming`.
   - When `final` series is clinched while `seasonStatus === "active"`, `championSlug` is set and winner has `winCup === 100`.
5. **Early-ended completed season with 0 playoff games (`2019-2020` shape, `endedEarly: true`, `playoffGames: []`):**
   - Simulates hypothetical bracket probabilities from final regular-season standings (`sum(winCup) ≈ 100`, `championSlug == null`).

In `tests/fetch-playoff-odds-attendance.test.ts`, add a test verifying:
- `fetchPlayoffOdds()` still invokes `rawSql` exactly 3 times in one `Promise.all` wave.
- The first SQL query selects `bracket_round`, `series_id`, and `series_game_number`.
- Upcoming `"tbd"` playoff games (e.g., Bo3 `sf-a` with `away_slug: "tbd"`, `home_slug: "tbd"`) are retained in `snapshot.playoffGames` while `seed-*` placeholders are excluded, and missing optional mock columns normalize cleanly to `null` / `"TBD"`.

- [ ] **Step 2: Run the new tests to verify they fail**

Run: `cd /Users/christorres/Desktop/bash/.worktrees/playoff-odds-wheel && npx vitest run lib/__tests__/playoff-odds.test.ts tests/fetch-playoff-odds-attendance.test.ts -t "completed|live|playoffGames"`
Expected: FAIL.

- [ ] **Step 3: Implement the 3 completed-regular-season branches & conditional playoff `stateHash` in `lib/playoff-odds.ts`**

- Implement the 3 mutually exclusive branches in `runCoreSimulation`'s `remainingGames.length === 0 && lockedSim.length === 0` block per Spec §4.4.B:
  1. Completed season with finalized playoff games (modern `bracketRound` + `seriesId` path AND legacy chronological reconstruction via `date` + `compareGamesChronological` + `gameType === "championship"` priority).
  2. Active/live playoffs with recognized `bracketRound` + `seriesId` series (scanning all games per `seriesId` for non-`"tbd"` teams, counting final wins, wiring canonical feeder series for remaining `"tbd"` sides without duplicating already-known teams, simulating via `bracketRand` + `simSeries(..., winsA, winsB)`).
  3. Unscheduled / early-ended fallback (simulating the standard seeded bracket from `resolveFinalBlocksWithDrawLots` via `bracketRand`).
- Append sorted `po:${g.id}:...` entries to `sigParts` in `computePlayoffOdds()` **only** when at least one `playoffGames` item has `status === "final" || status === "live"`.

- [ ] **Step 4: Update `lib/fetch-playoff-odds.ts` and `lib/cached-page-data.ts`**

- Add `g.bracket_round`, `g.series_id`, `g.series_game_number` to the schedule query in `lib/fetch-playoff-odds.ts` and extend `RawScheduleRow`.
- Collect `playoffGames` for `r.is_playoff` rows whose slugs do not start with `seed-` (retaining `"tbd"`), normalizing `bracket_round ?? null`, `series_id ?? null`, `series_game_number ?? null`, `time || "TBD"`, `game_type ?? null`, and pass `playoffGames` into `computePlayoffOdds()`.
- Bump cache keys in `lib/cached-page-data.ts` to `"playoff-odds-active-v7"` and `"playoff-odds-completed-v7"`.

- [ ] **Step 5: Run tests to verify all pass**

Run: `cd /Users/christorres/Desktop/bash/.worktrees/playoff-odds-wheel && npx vitest run lib/__tests__/playoff-odds.test.ts tests/fetch-playoff-odds-attendance.test.ts`
Expected: PASS.

---

### Task 3: Pure-SVG Championship Wheel Geometry Helpers & Component

**Files:**
- Create: `lib/playoff-wheel-geometry.ts`
- Create: `components/playoff-odds-wheel.tsx`
- Create: `lib/__tests__/playoff-wheel-geometry.test.ts`

**Interfaces:**
- Consumes: `PlayoffOddsSnapshot`, `TeamOddsRow`, `PlayoffRoundDescriptor`, `PlayoffRoundKey` (`lib/playoff-odds-types.ts`); `resolveTeamColor` (`lib/chart-colors.ts`); `getTeamLogoUrl` (`lib/team-logos.ts`); `getOptimizedLogoUrl` (`lib/optimized-logo.ts`); `TeamLogo` (`components/team-logo.tsx`).
- Produces:
  - `lib/playoff-wheel-geometry.ts`:
    - `export function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number): { x: number; y: number }` (`0°` = 12 o'clock, clockwise)
    - `export function annularSectorPath(cx: number, cy: number, innerR: number, outerR: number, startDeg: number, endDeg: number): string` (handles full-ring `endDeg - startDeg >= 359.99` via two `180°` arcs!)
    - `export function computeRingRadii(ringCount: number, rInner?: number, rOuter?: number, gap?: number): Array<{ innerR: number; outerR: number; midR: number }>`
    - `export function getRingSliceColors(baseHex: string, ringIndex: number, ringCount: number): { fill: string; textColor: "#111827" | "#ffffff"; stroke: string | null }`
    - `export function computeLabelPlacement(startDeg: number, endDeg: number, ringMidR: number, pillHalfWidth: number): { angleDeg: number; spanDeg: number } | null`
    - `export function resolveLogoAngles(items: ReadonlyArray<{ slug: string; targetDeg: number }>, minSeparationDeg?: number): Array<{ slug: string; targetDeg: number; placedDeg: number }>`
    - `export function formatWheelSlicePct(pct: number, spanDeg: number): string`
    - `export function computeWheelTeamOrder(teams: ReadonlyArray<TeamOddsRow>, baselineTeamOrder?: ReadonlyArray<string>): TeamOddsRow[]`
  - `components/playoff-odds-wheel.tsx`:
    - `export function PlayoffOddsWheel(props: { snapshot: PlayoffOddsSnapshot; highlightedSlug: string | null; onHighlight: (slug: string | null) => void; onSelectTeam: (slug: string) => void; baselineTeamOrder?: string[]; isWhatIfActive: boolean }): JSX.Element`

- [ ] **Step 1: Read `modern-web-guidance` skill before writing SVG/CSS/DOM code**

Check `/Users/christorres/.gemini/config/plugins/modern-web-guidance-plugin/skills/modern-web-guidance/SKILL.md` per skill mandate.

- [ ] **Step 2: Write failing unit tests in `lib/__tests__/playoff-wheel-geometry.test.ts`**

Cover:
1. `polarToCartesian`: `0°` maps to top `(cx, cy - r)`, `90°` maps to right `(cx + r, cy)`, `180°` maps to bottom `(cx, cy + r)`, `270°` maps to left `(cx - r, cy)`.
2. `annularSectorPath`: normal slice (`0°..90°`) emits valid `M ... A ... L ... A ... Z` with no `NaN`; full-circle (`0°..360°` and `0°..359.995°`) emits a non-degenerate dual-half-arc path (never collapses start == end!).
3. `computeRingRadii`: returns monotonically inward rings from `rOuter` to `rInner` for `2`, `3`, and `4` rings with exact `gap` spacing.
4. `getRingSliceColors`: standard dark/saturated color steps brighter from `ringIndex = 0` to `ringIndex = ringCount - 1`; very light colors (`#F9FAFB` Roadrunners, `#D3D3D3` Yetis, `#E5D500` Loons) return dark `#111827` text and a non-null crisp `stroke` outline; dark colors (`#252525` Landsharks, `#365DA6` Rink Rats) return `#ffffff` text.
5. `computeLabelPlacement`: dynamically computes `avoidHalfDeg = asin(pillHalfWidth / ringMidR)` per ring; a slice spanning `350°..50°` (crossing 12 o'clock) gets nudged into the unobstructed right interval rather than `20°` under the pill; a narrow `< 15°` slice returns `null`.
6. `resolveLogoAngles`: keeps well-spaced logos at `targetDeg`; pushes two adjacent tiny slices (`targetDeg: 200°` and `203°`) apart to at least `minSeparationDeg` (`18°`) without wrapping bugs around `0°/360°`.
7. `computeWheelTeamOrder`: sorts by `winCupPct desc → playoffPct desc → avgSeed asc → currentRank asc`, and holds baseline order when `baselineTeamOrder` is passed.

- [ ] **Step 3: Run geometry tests to verify they fail**

Run: `cd /Users/christorres/Desktop/bash/.worktrees/playoff-odds-wheel && npx vitest run lib/__tests__/playoff-wheel-geometry.test.ts`
Expected: FAIL (module does not exist).

- [ ] **Step 4: Implement `lib/playoff-wheel-geometry.ts`**

Implement all exported pure functions per Spec §4.5 with zero DOM dependencies and strict `Number.isFinite` safety.

- [ ] **Step 5: Run geometry tests to verify they pass**

Run: `cd /Users/christorres/Desktop/bash/.worktrees/playoff-odds-wheel && npx vitest run lib/__tests__/playoff-wheel-geometry.test.ts`
Expected: PASS.

- [ ] **Step 6: Implement `components/playoff-odds-wheel.tsx`**

Build `<PlayoffOddsWheel />` per Spec §4.5:
- Empty/legacy guard when `!snapshot.playoffRounds?.length` or all rounds sum to `<= 0`.
- Single `<svg viewBox="0 0 720 720" role="img" aria-label="Championship probability wheel">` with:
  - Concentric rings from `snapshot.playoffRounds` (outermost → innermost), rendering slices with `annularSectorPath`, `getRingSliceColors`, inline percentage `<text>` via `computeLabelPlacement`, keyboard focus + hover/tap handlers, and dimmed non-highlighted slices (`opacity: 0.28`, respecting `motion-reduce:transition-none`).
  - Orbiting perimeter logos at `rLogo = 304` via `resolveLogoAngles`, thin radial/angled leader ticks, `<image>` with `getOptimizedLogoUrl(getTeamLogoUrl(slug, snapshot.seasonId), 48)` (white circular backdrop for `yetis_1024.png` / transparent logos), and fallback monogram circle on image error/missing logo.
  - 12 o'clock translucent dark pill ring titles (`pointer-events-none`).
  - Center hole (`r = 52`): trophy vector + `"BASH Cup"` / `"Summer Cup"` by default; champion logo + `"Champion"` when `snapshot.championSlug` is set and nothing else is hovered; hovered team logo + bold `winCupPct` when a team is highlighted.
- Desktop right-hand **Round-by-Round Panel** (hovered team's full round breakdown + 95% MC margin + `"View team breakdown"` button, OR all teams ranked by `Win Cup %`) and mobile focus strip below the wheel (tapped team's round pills + `"View team"` button, OR compact team-logo strip).
- Mouse click opens `onSelectTeam(slug)`; touch tap (`pointerType === "touch"`) toggles `onHighlight(slug)` so mobile users inspect round odds before tapping `"View team"`.

---

### Task 4: Visual Switcher, URL Wiring & `PlayoffOddsTable` `Cup %` Summary Column

**Files:**
- Modify: `components/playoff-odds-view.tsx:1-492`
- Modify: `components/playoff-odds-page-client.tsx:1-61`
- Modify: `components/standings-content.tsx:1-280`
- Modify: `components/playoff-odds-table.tsx:10-222, 330-560, 745-840`
- Test: `tests/playoff-odds-ui.test.tsx`

**Interfaces:**
- Consumes: `PlayoffOddsChartView`, `parsePlayoffOddsChartView` (`lib/playoff-odds-types.ts`); `PlayoffOddsWheel` (`components/playoff-odds-wheel.tsx`); `computeWheelTeamOrder` (`lib/playoff-wheel-geometry.ts`).
- Produces:
  - `PlayoffOddsView` props extended with `initialChart?: PlayoffOddsChartView` and `onUrlStateChange?: (next: { mode: PlayoffOddsMode; team?: string; chart?: PlayoffOddsChartView }) => void`.
  - `PlayoffOddsTable` sortable `"winCupPct"` column (`Cup %`) inside the `Summary` group (mobile `colSpan={5}`, desktop `colSpan={6}`).

- [ ] **Step 1: Write failing UI & URL integration tests in `tests/playoff-odds-ui.test.tsx`**

Add tests covering:
1. **Default switcher state & tab navigation:** All-teams view mounts with `Season Trends` tab selected (`aria-selected="true"`) and `Championship Wheel` tab unselected (`aria-selected="false"`). Clicking `Championship Wheel` (or pressing `ArrowRight`) renders the SVG wheel, syncs `?chart=wheel` via `window.history.replaceState`, and preserves `?chart=wheel` when selecting a team and returning to `All teams`.
2. **Summer season Championship Wheel:** Switching to `Championship Wheel` on a Summer (`allTeamsQualify: true`) snapshot renders the outer **`Make Playoffs`** ring with `100%` for every team alongside `Make Semis`, `Make Finals`, and `Win Cup`.
3. **Wheel ↔ Table synchronized hover & drill-down:** Hovering a wheel slice/team sets highlight across rings & table; clicking a wheel slice opens `TeamOddsPanel`.
4. **`StandingsContent` URL cleanup:** On `/standings?view=odds&chart=wheel`, switching to the `Standings` or `Head to Head` tab strips `chart` (and `mode`) from the URL; returning to `Playoff Odds` restores `chart=wheel` if retained or respects `popstate`.
5. **`PlayoffOddsTable` `Cup %` Summary column:**
   - Renders `Cup %` inside the `Summary` group (`colSpan` matches rendered cells on mobile & desktop) and does **not** render `Semis %` or `Finals %` columns.
   - Sorting by `Cup %` reorders rows by `winCupPct`.
   - Renders `"Won"` pill when `snapshot.championSlug === row.slug`, `"<0.1%"` when `0 < winCupPct < 0.1`, `"—"` when `winCupPct === 0` or `undefined` (legacy snapshot).
6. **Legacy snapshot hydration safety:** Switching to `Championship Wheel` on a legacy pre-v7 snapshot missing `playoffRounds`, `roundPcts`, and `winCupPct` renders the graceful fallback message without throwing or producing `NaN`.

- [ ] **Step 2: Run the new UI tests to verify they fail**

Run: `cd /Users/christorres/Desktop/bash/.worktrees/playoff-odds-wheel && npx vitest run tests/playoff-odds-ui.test.tsx -t "Championship Wheel|Cup %|chart=wheel"`
Expected: FAIL.

- [ ] **Step 3: Wire `PlayoffOddsView`, `PlayoffOddsPageClient`, and `StandingsContent`**

- In `components/playoff-odds-view.tsx`:
  - Add `initialChart = "trends"` prop, local `chartView` state synced with `initialChart`, accessible `role="tablist"` (`Season Trends` | `Championship Wheel`) with `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard support above the All-Teams visual panel.
  - Extend all `onUrlStateChange` calls (`handleModeChange`, `handleSelectTeam`, `handleChartChange`) to pass `{ mode, team, chart }`.
  - Pass `playoffGames: baselineSnapshot.playoffGames` into the client-side `computePlayoffOdds()` What-If call.
  - Compute `baselineTeamOrder` from `baselineSnapshot.teams` via `computeWheelTeamOrder` and pass to `<PlayoffOddsWheel />`.
- In `components/playoff-odds-page-client.tsx`:
  - Read `initialChart = parsePlayoffOddsChartView(searchParams.get("chart"))`, pass to `PlayoffOddsView`, and sync `chart=wheel` (or delete `chart`) in `handleUrlStateChange`.
- In `components/standings-content.tsx`:
  - Parse `paramChart`, manage `oddsChart` state, sync in `useEffect` and `onPopState`, pass `initialChart={oddsChart}` to `PlayoffOddsView`, sync in `handleOddsUrlStateChange`, preserve in `handleViewChange("odds")`, and `params.delete("chart")` in `handleViewChange("standings" | "h2h")`, `handleSelectTeam`, and the H2H fallback `useEffect`.

- [ ] **Step 4: Add `Cup %` to `PlayoffOddsTable`'s Summary section**

In `components/playoff-odds-table.tsx`:
- Add `"winCupPct"` to `SortKey` and `sortedTeams` comparator.
- Bump Summary group header `colSpan` (`4 → 5` mobile, `5 → 6` desktop).
- Add the sortable `Cup %` `<th>` and `<td>` as the first column of `Summary` (visible on `mobileGroup === "details"` and `hidden md:table-cell`), rendering `"Won"` pill for `snapshot.championSlug === row.slug`, `"—"` for `undefined` / `<= 0`, `"<0.1%"` for `< 0.1`, and `${cupPct.toFixed(1)}%` with Radix `Tooltip` showing `formatSeedTooltipPct(cupPct)` + 95% MC margin `±X.X · Win Championship`.

- [ ] **Step 5: Run full `tests/playoff-odds-ui.test.tsx` to verify all pass**

Run: `cd /Users/christorres/Desktop/bash/.worktrees/playoff-odds-wheel && npx vitest run tests/playoff-odds-ui.test.tsx`
Expected: PASS.

---

### Task 5: Playoff Odds Methodology Updates (Disclosure + Full Calculations Page)

**Files:**
- Modify: `components/playoff-odds-methodology.tsx:1-177`
- Modify: `app/about/playoff-odd-calculations/page.tsx:1-1452`
- Test: `tests/playoff-odds-ui.test.tsx`

**Interfaces:**
- Consumes: `BASH_CALIBRATION` (`lib/playoff-odds.ts`), `PlayoffOddsSnapshot` (`lib/playoff-odds-types.ts`).
- Produces: Updated collapsible methodology disclosure and full `/about/playoff-odd-calculations` article documenting postseason simulation equations, empirical 285-game BASH playoff statistics, Championship Wheel mechanics, and MoneyPuck credit.

- [ ] **Step 1: Write a failing test verifying methodology disclosure mentions postseason bracket simulation & MoneyPuck**

Extend the existing `PlayoffOddsMethodology` test in `tests/playoff-odds-ui.test.tsx` to assert the disclosure explains postseason bracket simulation (Best-of-3 Fall / single-elim Summer, sudden-death OT, 285 historical BASH playoff games) and credits MoneyPuck for the concentric wheel inspiration.

- [ ] **Step 2: Run test to verify it fails**

Run: `cd /Users/christorres/Desktop/bash/.worktrees/playoff-odds-wheel && npx vitest run tests/playoff-odds-ui.test.tsx -t "PlayoffOddsMethodology"`
Expected: FAIL.

- [ ] **Step 3: Update `components/playoff-odds-methodology.tsx`**

- Add a concise **Postseason Bracket & Cup Odds** bullet under `BASH rules & calibration` explaining Log5 zero-HFA playoff games, Rule 411(b) sudden-death OT (no shootouts), Fall Play-In + Best-of-3 Semis/Finals ($P_{\text{Bo3}} = p^2(3 - 2p)$) vs. Summer single-elimination, live/completed playoff series locking, and empirical 285-game BASH playoff accuracy (`62.2%` Fall / `61.9%` Summer).
- Credit MoneyPuck (`moneypuck.com`) in the methodology footer note alongside Ken Roberts, Alan Ryder, and Tom Tippett.

- [ ] **Step 4: Update `app/about/playoff-odd-calculations/page.tsx`**

- Update `TOC_ITEMS` and add a dedicated numbered section (**Postseason bracket simulation & Championship Wheel**, renumbering subsequent sections cleanly):
  - **Equations (`FormulaCard`):** Single-game playoff Log5 win probability (`HFA = 0.50`, sudden-death OT per Rule 411(b)), closed-form Best-of-3 series win probability $P_{\text{Bo3}}(p) = p^2(3 - 2p)$, and partial-series binomial continuation for live playoffs.
  - **Empirical BASH Playoff Evaluation Table** across **285 decisive non-forfeit historical BASH playoff games** (`188` Fall across `25` seasons; `97` Summer across `26` seasons):
    - Playoff vs. regular-season scoring & OT (`5.94` vs. `~7.5` goals/game and `13.8%` OT in Fall; `10.15` vs. `~12.3` goals/game and `14.4%` OT in Summer).
    - Playoff bench attendance surge (`11.09 → 13.41` dressed/team in Fall; `8.77 → 10.40` in Summer) and why `BASH Full-Strength Adj` improves Fall playoff Brier (`0.23328` vs. `0.23618`) and Log-Loss (`0.65873` vs. `0.66525`) as regular-season bench disparities even out.
    - Zero home-rink edge confirmed (`51.6%` Fall / `51.5%` Summer home win rate vs. `59.6%` / `62.9%` higher-seed win rate).
    - 4-model out-of-sample playoff table (`BASH Weighted`: `62.2%` / `0.23618` Fall, `61.9%` / `0.22693` Summer; `BASH Full-Strength Adj`: `61.7%` / `0.23328` Fall, `61.9%` / `0.23092` Summer; `SCS Classic`: `60.1%` / `0.23112` Fall, `59.8%` / `0.23319` Summer; `50/50`: `50.0%` / `0.25000`).
    - Top-seed championship rate: **`52.0%`** in Fall Bo3 (`13/25` seasons) vs. **`42.3%`** in Summer single-elimination (`11/26` seasons).
  - **Architecture & Wheel Notes:** Isolated `bracketRand` stream (zero regular-season drift), live/completed series locking, MoneyPuck-inspired concentric ring normalization, and Summer League's intentional `100%` outer `Make Playoffs` ring.
- Update `WORKFLOW_STEPS` (Stage `04` includes postseason bracket playout), header badge copy if appropriate, and `REFERENCES` (add MoneyPuck Playoff Odds link & attribution).

- [ ] **Step 5: Run tests to verify pass**

Run: `cd /Users/christorres/Desktop/bash/.worktrees/playoff-odds-wheel && npx vitest run tests/playoff-odds-ui.test.tsx -t "PlayoffOddsMethodology"`
Expected: PASS.

---

### Task 6: Update Existing PRD, TDD & Spec Docs

**Files:**
- Modify: `docs/prd-playoff-odds.md`
- Modify: `docs/tdd-playoff-odds.md`
- Modify: `docs/superpowers/specs/2026-11-29-playoff-odds-wheel-design.md`

- [ ] **Step 1: Update `docs/prd-playoff-odds.md`**
  - Add link to `docs/superpowers/specs/2026-11-29-playoff-odds-wheel-design.md` in Related Docs.
  - Move **Playoff Bracket Win / Championship Odds** out of §2.2 Non-Goals into §2.1 Goals, documenting postseason round simulation, the `Season Trends | Championship Wheel` switcher (with `Season Trends` default and `?chart=wheel`), Summer's intentional `100%` outer `Make Playoffs` ring, the `Cup %` Summary column in `PlayoffOddsTable`, and the empirical 285-game playoff evaluation stats.
  - Update §4.3 (Layout & Sections) and §6 (Verification & Success Criteria) with round-sum conservation invariants.

- [ ] **Step 2: Update `docs/tdd-playoff-odds.md`**
  - Link `docs/superpowers/specs/2026-11-29-playoff-odds-wheel-design.md` in Related Docs.
  - Document `PlayoffBracketGame`, `PlayoffRoundDescriptor`, `roundPcts` / `winCupPct` (`round3`), `championSlug`, `resolveBracketPlan()`, isolated `bracketRand`, the 3 completed-regular-season branches (modern/legacy historical + live playoffs + early-ended fallback), `v7` cache keys in `lib/cached-page-data.ts`, and `lib/playoff-wheel-geometry.ts` + `components/playoff-odds-wheel.tsx`.

- [ ] **Step 3: Mark `docs/superpowers/specs/2026-11-29-playoff-odds-wheel-design.md` status as `Implemented` once verification passes** (done at the end of Task 7).

---

### Task 7: Full Verification Gate & Desktop/Mobile Visual Verification

**Files:**
- Verify all modified/created files in `/Users/christorres/Desktop/bash/.worktrees/playoff-odds-wheel`

- [ ] **Step 1: Run full test suite, typecheck, linter, and production build**

```bash
cd /Users/christorres/Desktop/bash/.worktrees/playoff-odds-wheel
pnpm test:run --maxWorkers=4
pnpm typecheck
pnpm lint
pnpm build
```
Expected: All test files pass, zero TypeScript errors, zero Oxlint warnings/errors, clean production build.

- [ ] **Step 2: Visual verification in browser on Desktop (`1280px`) and Mobile (`390px`)**

Start dev server in `.worktrees/playoff-odds-wheel` (e.g., `pnpm dev --port 3099`), then inspect via the `browser` subagent:
- `/playoff-odds` (Fall active season `bash-2026-2027`): verify `Season Trends` loads by default, `Cup %` appears cleanly in `PlayoffOddsTable`'s Summary section, switching to `Championship Wheel` updates `?chart=wheel`, shows crisp 4-ring wheel with non-overlapping 12 o'clock ring labels and orbiting logos, hover highlights across all rings, and locking a What-If game updates the wheel live!
- `/playoff-odds?season=2026-summer&chart=wheel`: verify Summer season keeps the outer `Make Playoffs` ring (`100%` all 6 teams), shows exact completed bracket rings (`Make Semis`, `Make Finals`, `Win Cup` 100% champion ring), and shows `"Won"` in `Cup %`.
- `/standings?view=odds&chart=wheel` on both desktop and `390px` mobile: verify zero horizontal clipping and clean URL cleanup when switching to `Standings` or `Head to Head`.
- `/about/playoff-odd-calculations`: verify the new postseason bracket equations and 285-game empirical stats table render cleanly on desktop and mobile.

- [ ] **Step 3: Final spec status update & cleanliness check**

Update status line in `docs/superpowers/specs/2026-11-29-playoff-odds-wheel-design.md` to `Implemented`, run `git status` and `git diff --stat` inside `.worktrees/playoff-odds-wheel` to confirm no stray files, and leave changes uncommitted for user review.
