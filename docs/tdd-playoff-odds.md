# TDD: BASH Playoff Odds Predictor — Stats Pipeline & Site/UX Architecture

> **Status**: Implemented  
> **Author**: BASH Development Team  
> **Created**: 2026-11-22  
> **Branch**: `sports_club_stats_rebuild`  
> **Related Docs**:
> - [Product Requirements Document](./prd-playoff-odds.md)
> - [Attendance Impact & Full-Strength Design Doc](./superpowers/specs/2026-11-23-playoff-odds-attendance-design.md)
> - [Championship Wheel & Postseason Simulation Design Doc](./superpowers/specs/2026-11-29-playoff-odds-wheel-design.md)
> - [Deep Research Report](./research-sports-club-stats.md)

---

## Architecture Overview: Decoupled Two-Layer Design

Per product requirements, this technical design is strictly separated into two independent architectural domains connected by a single immutable data contract (`PlayoffOddsSnapshot`):

```mermaid
flowchart LR
  subgraph PartA["Part A: Stats Pipeline (Computation, Cadence & Cache)"]
    DB["Neon Postgres (games, seasons, teams, player_game_stats, goalie_game_stats)"] --> Load["Season Schedule & Boxscore Attendance Loader"]
    Load --> Sig["State Signature Hash (FNV-1a)"]
    Sig --> Kernel["Monte Carlo Kernel (100k iters, ~110ms)"]
    Kernel --> BG["Single-Pass Big Games Accumulator"]
    Kernel --> Tail["Isolated Tail-Probe Pass (What-If)"]
    Kernel --> Replay["Deterministic Matchday Replay (Timeline + Delta)"]
    BG --> Snap["PlayoffOddsSnapshot"]
    Tail --> Snap
    Replay --> Snap
    Hooks["Score Finalize / Admin Edit / Daily Sync"] -. "revalidateTag('playoff-odds')" .-> Cache["Next.js unstable_cache + Optional DB Snapshot"]
    Snap --> Cache
  end

  subgraph PartB["Part B: Site & UX Layer (APIs & Frontend)"]
    Cache --> API["GET /api/bash/playoff-odds"]
    Cache --> RSC["Server Components (/standings & /playoff-odds)"]
    API --> SWR["usePlayoffOdds SWR Hook"]
    RSC --> SWR
    SWR --> UI["PlayoffOddsTab (Table, Big Games, Team Panel)"]
    UI --> LocalSim["Client What-If Re-Sim (20k iters, ~25ms)"]
  end
```

---

# Part A: Stats Pipeline Architecture

## A.1 Update Cadence Analysis: Weekly vs. Daily vs. After Games Are Scored

A central architectural question is **when and how the Monte Carlo simulation pipeline should run**: once per week, on a daily cron, or immediately after games are scored?

### Empirical Performance Reality Check

Unlike Ken Roberts's 2008 NHL simulator (30 teams, 1,230 games, multi-minute C# runs), BASH has **6–7 teams and 24–63 regular-season games**. Our Node/TypeScript typed-array kernel benchmarked on real 2018–2019 BASH data (7 teams, 24 remaining games) ran:

| Workload | Iterations | Measured Latency (Single Thread) |
|---|---:|---:|
| Main Simulation + Single-Pass Big Games | 100,000 | **~85–135 ms** |
| Isolated Tail-Probing Pass (Win-Out / Lose-Out per team) | 1,000 × 2 × 7 teams | **~15–20 ms** |
| Historical Matchday Replay (e.g., 5–15 matchdays @ 10,000 iters/day) | 50,000–150,000 | **~45–120 ms** |
| **Total Full Cold Snapshot Generation** | **~200k–260k total** | **~160–275 ms** |
| Client-Side Interactive What-If Override | 20,000 | **~20–30 ms** |

### Comparison of Pipeline Cadence Options

| Cadence Strategy | Freshness After Saturday Games | Operational Complexity | Failure / Drift Risk | Verdict |
|---|---|---|---|---|
| **1. Weekly Cron Only** (e.g., Sunday night) | **Poor** — Games happen Saturday 9am, 11am, 1pm; players check standings/odds *between* games and Saturday evening. Weekly cron leaves data stale for 24–144 hours if a reschedule or mid-week forfeit occurs. | Medium (new Vercel cron + storage) | High if cron fails or admin edits a score Tuesday | **Rejected** |
| **2. Daily Cron Only** (`/api/bash/sync` at `00:00 UTC`) | **Mediocre** — Still stale for ~6–14 hours on Saturday afternoon right when traffic peaks after BASH games end! | Low (reuse existing cron) | Medium (admin score edits still lag up to 24h) | **Insufficient alone; good as safety net** |
| **3. Event-Driven After Games Are Scored + Daily Cron Safety Net + Content-Addressed Caching (RECOMMENDED)** | **Instant (`< 30s`)** — Immediately reflects every finalized game (`scorekeeper/finalize`), admin score/forfeit edit (`schedule/[gameId]`), and Sportability sync (`/api/bash/sync`). | **Very Low** — Zero new cron jobs, zero Neon transaction risk, deterministic output across serverless instances. | **Minimal** — Deterministic hash key guarantees identical results; if cache ever evicts, cold compute finishes in ~200 ms. | **Selected Architecture** |

### Recommended Pipeline Strategy (Two-Tier Execution)

1. **Tier 1 (Immediate v1 — Active in Production Immediately, Zero Schema Migration Needed)**:
   - **Content-Addressed Deterministic Compute + Tag-Invalidated `unstable_cache`**:
     - `fetchPlayoffOddsSnapshot(seasonId, mode)` queries the season's regular-season games + season metadata in a single `Promise.all` (1 Neon HTTP round-trip wave, matching `AGENTS.md`), computes a canonical **State Signature Hash** from `(seasonId, mode, playoffSpots, sortedGamesState)`, and runs the deterministic Monte Carlo pipeline inside Next.js `unstable_cache` (tagged `["seasons", "playoff-odds", "public-page-data"]`, TTL `30s`–`300s`).
     - Because the PRNG is **seeded from the State Signature Hash**, any two serverless cold starts computing the same game state produce **bit-for-bit identical probabilities**—eliminating Monte Carlo "jitter" on page refresh!
   - **Event-Driven Invalidation Hooks ("After Games Are Scored")**:
     - Call `revalidateTag("playoff-odds")` (alongside `"seasons"`) at every single write boundary where game scores, statuses, or schedules change:
       1. `POST /api/bash/scorekeeper/[id]/finalize` — right after `games` is updated to `status = 'final'` (line ~787, inside/alongside `after()`).
       2. `PATCH` & `DELETE /api/bash/admin/seasons/[id]/schedule/[gameId]` — already calls `revalidateTag("seasons")`.
       3. `POST /api/bash/admin/seasons/[id]/schedule` & `/generate` & `/playoffs` — already call `revalidateTag("seasons")`.
       4. `GET /api/bash/sync` (daily `0 0 * * *` Vercel cron) — add `revalidateTag("playoff-odds")` whenever `scheduleResult.updatesApplied > 0` or `gamesCreated > 0` (acts as daily reconciliation safety net!).
   - **Historical Timeline Optimization**:
     - Completed past matchdays never change! Each historical matchday point `(seasonId, mode, matchdayDate, gamesUpToDateHash)` is deterministic and can be cached independently or computed in ~60 ms total at `10,000` iterations per matchday (standard error `< 0.5%`, visually indistinguishable on a chart).
2. **Tier 2 (Optional Additive Persistence — `playoff_odds_snapshots` Table)**:
   - Documented in Section B.2 below as a clean additive migration (`scripts/deploy-playoff-odds-schema.ts`) once the team wants permanent archived snapshots in Postgres (e.g., for external push alerts *"Your team's playoff odds jumped +18% today!"* or historical auditing across future model versions).
   - Uses single-statement idempotent `INSERT ... ON CONFLICT (season_id, mode, state_hash) DO UPDATE`—strictly respecting BASH's `neon-http` no-`db.transaction()` constraint.
   - Crucial decoupling: the read path gracefully falls back to Tier 1 compute if the table is not yet deployed, so **zero destructive or premature production DB changes are required**.

---

## A.2 Core Simulation Engine (`lib/playoff-odds.ts`)

The entire stats pipeline lives in a pure, zero-DB, zero-React TypeScript module (`lib/playoff-odds.ts`) so it executes identically on:
- **Node.js / Vercel Serverless** (100,000 iterations for official public snapshots)
- **Browser Client** (20,000 iterations for instant Interactive What-If game overrides)
- **Vitest Test Suite** (deterministic reproducible assertions)

### A.2.1 Season Rules & Playoff Format Resolution

```ts
export interface PlayoffFormat {
  teamCount: number
  playoffSpots: number
  directByeSpots: number // e.g., 3 in 7-team 5-spot Fall (Rule 412: Seeds 1-3 bye, 4v5 play-in)
  hasPlayIn: boolean     // true when playoffSpots === 5 && teamCount >= 7 && seasonType === "fall"
  allTeamsQualify: boolean // true in Summer (Rule 219) or playoffSpots >= teamCount
}
```

Resolution order (`resolvePlayoffFormat`):
1. Identify active regular-season teams from non-legacy (`!isLegacyTeamSlug`) games where `gameType === "regular" && !isPlayoff`.
2. Determine `playoffSpots`:
   - If `seasonStatus === "completed"` and actual non-legacy playoff games exist with `>= 2` distinct participants, use `Math.min(actualPlayoffTeamCount, teamCount)` (fixes historical DB seasons that predate the `playoff_teams` column and retained default `4`).
   - Else if `seasonType === "summer"`, default to `teamCount` (Rule 219: all teams qualify) unless an explicit `playoffTeams` `< teamCount` was configured on an active season.
   - Else if `configuredPlayoffTeams` is explicitly set and valid (`1 <= configuredPlayoffTeams <= teamCount`), use it (for active `bash-2026-2027`, DB has `playoff_teams = 5`!).
   - Else apply Rule 412 fallback: `teamCount >= 7 ? 5 : Math.min(4, teamCount)`.
3. Set `hasPlayIn = seasonType === "fall" && playoffSpots === 5 && teamCount >= 7` and `directByeSpots = hasPlayIn ? 3 : 0`.

### A.2.2 Calibration Constants (Season-Blocked LOSO CV on 2,107 BASH Games)

```ts
export const BASH_CALIBRATION = {
  fall: {
    pythagenPuckPower: 0.22,
    ebShrinkageGames: 4,
    goalPriorGames: 4,           // Pre-ratio Gamma-Poisson shrinkage toward league mean
    leagueMeanGoalsPerTeam: 3.73,
    otRate: 0.075,               // Calibrated OT win rate (counts toward ROW)
    soRate: 0.045,               // Calibrated Shootout win rate (excluded from ROW)
    homeFieldAdvantage: 0.50,    // Single outdoor venue (zero HFA)
    strengthConcentration: 1.5,  // Beta posterior concentration (84.9% / 91.9% coverage, PIT var 0.0833)
    regMarginCdf: [0.2174, 0.4149, 0.5976, 0.7406, 0.8305, 1.0],
    regLoserGoals: 2,
    otLoserGoals: 3,
    attendance: {
      lowP20: 9, medianP50: 11, highP80: 13,
      presetHeadcounts: { low: 8.3, avg: 11.0, high: 13.8 },
      logOddsSlope: 1.703,
      goalDiffSlope: 3.882,
    },
  },
  summer: {
    pythagenPuckPower: 0.458,
    ebShrinkageGames: 4,
    goalPriorGames: 4,
    leagueMeanGoalsPerTeam: 6.13,
    otRate: 0.055,
    soRate: 0.035,
    homeFieldAdvantage: 0.50,
    strengthConcentration: 3,    // Beta posterior concentration (82.7% / 92.0% interval coverage)
    regMarginCdf: [0.2152, 0.3914, 0.5451, 0.6701, 0.7766, 1.0],
    regLoserGoals: 4,
    otLoserGoals: 5,
    attendance: {
      lowP20: 7, medianP50: 9, highP80: 11,
      presetHeadcounts: { low: 6.0, avg: 9.0, high: 11.8 },
      logOddsSlope: 1.276,
      goalDiffSlope: 2.747,
    },
  },
} as const
```

### A.2.3 Team Strength Calculation (4 Modes) & Per-Iteration Bayesian Uncertainty

For each team $i$ from completed regular-season games (double forfeits give `0-5` loss & `0 pts` per Rule 208; single forfeits give `5-0` 3-pt win; historical non-forfeit ties award `1 pt` each with `0` ROW and `resultLabel: "T"`; non-forfeit goals with shootout winning goals stripped are used for PythagenPuck scoring rates so administrative forfeits and shootout tiebreakers don't distort goal efficiency):
- **`weighted` (Default — BASH Weighted)**:
  - Pre-ratio Gamma-Poisson goal-rate shrinkage toward empirical league mean $\mu$ (`3.73` Fall, `6.13` Summer) with $m = 4$ prior games (eliminating shutout singularities):
    $$\text{GFg}_i = \frac{\text{GF}_{\text{played}} + m \mu}{\text{GP}_{\text{played}} + m}, \qquad \text{GAg}_i = \frac{\text{GA}_{\text{played}} + m \mu}{\text{GP}_{\text{played}} + m}$$
  - $E_i = \max(0.5, (\text{GFg}_i + \text{GAg}_i)^P)$ (`P = 0.22` Fall, `0.458` Summer)
  - $S_{\text{raw}, i} = \frac{\text{GFg}_i^{E_i}}{\text{GFg}_i^{E_i} + \text{GAg}_i^{E_i}}$
  - $S_i = \frac{\text{GP}_{\text{played}} \cdot S_{\text{raw}, i} + C \cdot 0.5}{\text{GP}_{\text{played}} + C}$ (`C = 4`), clamped to `[0.05, 0.95]`.
- **`full_strength` (BASH Full-Strength Adj)**:
  - For each played non-forfeit game with two-sided boxscores (`teamAtt > 0 && oppAtt > 0`), symmetrically de-attends goals by $\Delta g = \text{goalDiffSlope} \cdot \ln(\text{teamAtt} / \text{oppAtt})$ ($\text{adjGF} = \max(0, \text{GF} - 0.5\Delta g)$, $\text{adjGA} = \max(0, \text{GA} + 0.5\Delta g)$, preserving $\text{GF} + \text{GA}$) and passes the de-attended totals through the exact same `computeWeightedStrength()` pipeline. `TeamOddsRow.strength` continues to report Observed `Str` while simulations and timeline replay use `fullStrength`.
- **`50_50` (Coin Flip)**:
  - $S_i = 0.500$ for all teams (fixed across iterations).
- **`classic` (Sports Club Stats Exact Replica)**:
  - $S_{\text{raw}, i} = \text{GP}_i > 0 ? \frac{\text{PTS}_i}{3 \cdot \text{GP}_i} : 0.5$
  - Season completion $f_i = \frac{\text{GP}_i}{\text{GP}_i + \text{Rem}_i}$
  - Ken's exact `p225` regression:
    $$r(f) = \begin{cases} (-1.5 f + 1.0) + 0.1 f & f < 0.5 \\ (-0.5 f + 0.5) + 0.1 f & f \ge 0.5 \end{cases}$$
  - $S_i = S_{\text{raw}, i} - (S_{\text{raw}, i} - 0.5) \cdot r(f_i)$, clamped to `[0.05, 0.95]`.
- **Bayesian Strength Sampling (`weighted` & `full_strength` only)**: At the start of each MC iteration, draw $\theta_i \sim \text{Beta}(\kappa_i S_i, \kappa_i (1 - S_i))$ via Marsaglia–Tsang Gamma sampling, where $\kappa_i = k \cdot (\text{GP}_{\text{played}} + C + m)$ (`k = 1.5` Fall, `k = 3` Summer), calibrated to remaining-season CRPS and PIT variance. `classic` mode uses fixed regressed strengths (no Beta sampling) for faithful Sports Club Stats parity.

### A.2.4 Matchup Outcome Probabilities (Normalized Extra-Time + 3-2-1 Decompression)

For remaining game $g$ with Away team $a$ and Home team $h$:
1. Overall win probability via **Bill James Log5** (`HFA = 0.50`):
   $$p_h = \frac{\theta_h (1 - \theta_a)}{\theta_h (1 - \theta_a) + \theta_a (1 - \theta_h)}, \qquad p_a = 1 - p_h$$
2. **Normalized matchup-scaled extra-time probability**: Compute closeness $c_g = \max(0.35, 1 - 2|p_h - 0.5|)$ and normalize by the season-wide mean closeness (`computeExtraTimeNorm`) — using a deterministic 100-draw pre-loop expectation when Beta strength sampling is enabled to prevent concave Jensen's-inequality drift — so the simulated league-average OT+SO rate equals the calibrated target (`12.0%` Fall, `9.0%` Summer).
3. **3-2-1 Points Decompression**: Solve for regulation propensity $q = \text{clamp}\!\left(\frac{p_h - 0.5 p_{\text{extra}}}{1 - p_{\text{extra}}}, 0.001, 0.999\right)$ so expected 3-2-1 points share matches Log5 $p_h$ without double compression.
4. Six mutually exclusive outcomes summing to `1.0` (`HOME_REG`, `HOME_OT`, `HOME_SO`, `AWAY_SO`, `AWAY_OT`, `AWAY_REG`), with cumulative thresholds `[c0..c4, 1.0]` per game.
5. **Empirical Goal Margins**:
   - OT/SO: winning margin = `1` (`GF += otLoserGoals + 1` winner, `otLoserGoals` loser — `3` Fall / `5` Summer).
   - Regulation: drawn from empirical Fall (`[0.2174, 0.4149, 0.5976, 0.7406, 0.8305, 1.0]`, `regLoserGoals = 2`) or Summer (`[0.2152, 0.3914, 0.5451, 0.6701, 0.7766, 1.0]`, `regLoserGoals = 4`) CDFs.
   - What-If locked games (`whatIfLock: "reg" | "extra"`) also simulate realistic margins and OT-vs-SO ROW credit per iteration rather than using hardcoded scores.

### A.2.5 Exact Rule 213 Tiebreaker Implementation (Hot-Loop Optimized)

Inside each Monte Carlo iteration, we maintain flat `Int16Array` state arrays indexed `0..T-1` (`T ≤ 12`):
- `pts[T]`, `row[T]`, `gd[T]`, `gf[T]`
- Pairwise Head-to-Head matrices of length `T * T`:
  - `h2hPts[i * T + j]` — points earned by team `i` against team `j`
  - `h2hGames[i * T + j]` — games played between team `i` and team `j`

Sorting algorithm (`rankTeamsRule213`):
1. Primary sort by `pts[i]` descending, then `row[i]` descending (handles ~90% of slots immediately with zero H2H allocations!).
2. Scan for contiguous tied blocks where `pts` AND `row` are equal (`blockLen >= 2`):
   - Resolve tied block recursively via `resolveTiedBlock(indices)`:
     - **Step 3 (H2H % of available points among tied clubs)**: For each team $i$ in the tied subset $S$:
       $$\text{avail}_i = 3 \sum_{j \in S,\, j \ne i} \text{h2hGames}[i, j], \qquad \text{h2hPct}_i = \frac{\sum_{j \in S,\, j \ne i} \text{h2hPts}[i, j]}{\text{avail}_i}$$
       - Only apply H2H separation if every team in $S$ has played at least one game against the subset (`avail_i > 0`) AND the H2H graph among $S$ is connected (`isH2hGroupConnected`); otherwise proceed to GD.
       - Sort $S$ by `h2hPct` descending. If this splits $S$ into smaller tied sub-groups (e.g., a 3-way tie narrows to a 2-way tie), recursively apply `resolveTiedBlock` on each remaining sub-group (official Rule 213 recursive tiebreaking!).
     - **Step 4 (`GD`)**: Sort any still-tied subgroup by `gd[i]` descending.
     - **Step 5 (`GF`)**: Sort any still-tied subgroup by `gf[i]` descending (standings-table fallback beyond official Rule 213(iv)).
     - **Step 6 (`DrawLots`)**: Break any absolute deadlocks using a per-iteration PRNG shuffle rank (eliminating alphabetical bias!).

### A.2.6 Single-Pass Big Games Conditional Accumulator (`O(N)`)

For the $K$ tracked upcoming games in the Big Games window (next matchday + next 2 weeks, capped at e.g. $K \le 12$ games):
- Preallocate flat typed arrays of size `K * 4 * T` (4 UI outcomes: `0 = Away Reg`, `1 = Away OT/SO`, `2 = Home OT/SO`, `3 = Home Reg`):
  - `bgOutcomeCounts[K * 4]` (`Int32Array`)
  - `bgPlayoffHits[(K * 4 + outcome) * T + team]` (`Int32Array`)
  - `bgSeedSums[(K * 4 + outcome) * T + team]` (`Float64Array`)
- During each simulation iteration $s \in [0, N)$:
  1. Record the simulated 4-bucket outcome `simOutcome[k]` for each tracked game $k$.
  2. After ranking teams `0..T-1` into final seeds `seedOf[t] ∈ [1..T]`, increment `bgOutcomeCounts`, `bgPlayoffHits` (if `seedOf[t] <= playoffSpots`), and `bgSeedSums` in a tiny inner loop (`K * T ≤ 84` integer increments per iteration!).
- After the loop, for every game $k$, outcome $o \in \{0..3\}$, and team $t$:
  - `P(playoffs | g_k = o) = bgPlayoffHits / bgOutcomeCounts`
  - `E[seed | g_k = o] = bgSeedSums / bgOutcomeCounts`
  - `lowSample = bgOutcomeCounts < 500` (renders `*` flag).
  - Swings are **regulation-anchored** (`|P(Away Reg) - P(Home Reg)|`) and third-party watching teams are filtered by `z >= 2.5` + `≥ 0.5 pp` playoff swing (or `≥ 0.15` seed swing); OT/SO cells must beat the better regulation outcome by `> 2 SE` to claim `bestOutcome`.
- Zero extra simulation passes; mathematically guaranteed consistency with the main table!

### A.2.7 Separate Unbiased What-If Tail Probing (`sidereal` `#10674` Fix)

During the main 100,000-iteration loop, we tally `(team, remainingPtsBucket) → { count, playoffHits, seedSum, bestSeed, worstSeed }`.
After the main loop completes (only when remaining games $> 0$):
- Run an **isolated** pass for each team $t$:
  - Force team $t$ to **win out** (all remaining games = regulation win, `+3 pts` each) across `1,000` independent iterations; simulate all other teams' games normally.
  - Force team $t$ to **lose out** (all remaining games = regulation loss, `0 pts` each) across `1,000` independent iterations; simulate all other teams' games normally.
- Merge tail-probe buckets **only into `whatIfRows` where main-pass `count < 25`** (tagging those rows `isTailProbe: true`), flag non-tail rows with `count < 250` as `lowSample: true` (`*`), and NEVER add tail probes to main `playoffPct` or `seedPcts`!

### A.2.8 Exact Max-Flow Clinch & Elimination Verification

To guarantee `"In"` and `"Out"` badges are mathematically exact (avoiding Ken's `p270` false-elimination pitfall):
1. **Edmonds–Karp Max-Flow over Remaining Schedule (`computeExactClinchElim`)**:
   - **Guaranteed Clinched (`clinched: true`)**: Assume team $t$ loses out in regulation (`0` remaining points). Test whether *any* subset $R$ of `playoffSpots` rivals can simultaneously reach $t$'s point total (`canMeetPointNeeds`), accounting for shared remaining games between rivals (each game distributes exactly `3` points) and ROW bounds. If no such subset is feasible, mark `clinched = true` (`"In"`).
   - **Guaranteed Eliminated (`eliminated: true`)**: Assume team $t$ wins out in regulation (`+3 pts/game`, `+1 ROW/game`). Test whether *any* completion allows at most `playoffSpots - 1` rivals to finish ahead of $t$ (`canAbsorbGamePoints`), respecting ROW bounds. If no completion saves $t$, mark `eliminated = true` (`"Out"`).
   - Tiebreakers beyond ROW (H2H, GD) are treated conservatively so neither label is ever awarded falsely.
2. If `playoffPct === 100` in MC but `!clinched`, display **`>99.9%`** (still technically catchable!). If `playoffPct === 0` in MC but `!eliminated`, display **`<0.1%`** (still mathematically alive!).

### A.2.9 Deterministic Historical Timeline & Matchday-over-Matchday Delta

Rather than relying on fragile historical cron snapshots that break whenever a score is corrected (`p86`/`p328`):
- Extract the sorted unique dates of completed regular-season games: $D = [d_1, d_2, \dots, d_m]$.
- For each matchday $d_k \in D$ (plus pre-season baseline $d_0$ when $m \ge 1$):
  - Treat games with `date <= d_k` as final and games with `date > d_k` as upcoming.
  - Run the exact same deterministic kernel at `10,000` iterations for older matchdays, **`100,000` iterations for the immediately preceding matchday $d_{m-1}$** (eliminating bye-week delta jitter), and reuse the main `100,000`-iteration snapshot directly for $d_m$!
- **Matchday Delta (`playoffDelta`, `avgSeedDelta`)**:
  - `currentSnapshot[t].playoffPct - previousMatchday[t].playoffPct`
  - `currentSnapshot[t].avgSeed - previousMatchday[t].avgSeed` (where negative delta = improved/higher seed, e.g., `2.9 → 2.4 = -0.5` ↑).

### A.2.10 RPI Calculation (Ken Roberts Formula)

Displayed as an informational column matching Sports Club Stats (never used in simulation weighting):
- For each team $i$, `WP[i] = pts[i] / (3 * gp[i])` (using BASH 3-2-1 point fraction).
- `OWP[i]`: Average `WP` of team $i$'s completed opponents (computed excluding head-to-head games against team $i$, per NCAA/SCS standard).
- `OOWP[i]`: Average `OWP` of team $i$'s completed opponents.
- `RPI[i] = 0.25 * WP[i] + 0.50 * OWP[i] + 0.25 * OOWP[i]`, ranked `1..T`.

---

# Part B: Site & UX Architecture (Data Models, APIs, & Frontend Support)

## B.1 TypeScript Data Contracts (`lib/playoff-odds-types.ts`)

Clean, JSON-serializable contract shared across server pipeline, REST API, SWR hook, and React components:

```ts
export type PlayoffOddsMode = "weighted" | "full_strength" | "50_50" | "classic"

export type BigGameOutcomeKey = "away_reg" | "away_ot" | "home_ot" | "home_reg"

export type AttendanceTier = "low" | "avg" | "high"

export interface AttendanceCalibration {
  lowP20: number
  medianP50: number
  highP80: number
  presetHeadcounts: Record<AttendanceTier, number>
  logOddsSlope: number
  goalDiffSlope: number
}

export interface GameAttendanceOverride {
  away?: AttendanceTier
  home?: AttendanceTier
}

export function isGoalWeightedMode(mode: PlayoffOddsMode): boolean {
  return mode === "weighted" || mode === "full_strength"
}

export interface PlayoffSimGame {
  id: string
  date: string
  time: string
  location: string
  awaySlug: string
  awayName: string
  homeSlug: string
  homeName: string
  awayScore: number | null
  homeScore: number | null
  awayAttendance?: number | null
  homeAttendance?: number | null
  status: "final" | "upcoming" | "live"
  isOvertime: boolean
  hasShootout: boolean
  isForfeit: boolean
  whatIfLock?: "reg" | "extra"
}

export interface PlayoffOddsSnapshot {
  seasonId: string
  seasonName: string
  seasonType: "fall" | "summer"
  seasonStatus: string
  mode: PlayoffOddsMode
  stateHash: string
  generatedAt: string
  iterations: number
  computeMs: number
  gamesPlayed: number
  gamesRemaining: number
  totalRegularGames: number
  endedEarly: boolean
  format: {
    teamCount: number
    playoffSpots: number
    directByeSpots: number
    hasPlayIn: boolean
    allTeamsQualify: boolean
  }
  calibration: {
    pythagenPuckPower: number
    ebShrinkageGames: number
    goalPriorGames?: number
    leagueMeanGoalsPerTeam?: number
    otRate: number
    soRate: number
    homeFieldAdvantage: number
    strengthConcentration: number
    regMarginCdf: readonly number[]
    regLoserGoals: number
    otLoserGoals: number
    attendance: AttendanceCalibration
  }
  teams: TeamOddsRow[]
  bigGames: BigGameImpact[]
  nextMatchdayDate: string | null
  timeline: TimelinePoint[]
  /** Compact regular-season schedule enabling zero-fetch client-side What-If overrides */
  regularGames: PlayoffSimGame[]
  /** Active postseason round descriptors ordered outermost -> innermost (includes Make Playoffs in Summer) */
  playoffRounds?: PlayoffRoundDescriptor[]
  /** Compact postseason bracket games for series-length inference, live playoffs, and historical outcomes */
  playoffGames?: PlayoffBracketGame[]
  /** Decided champion slug on completed or clinched postseasons */
  championSlug?: string | null
  teamColors?: Record<string, string>
}

export interface TeamOddsRow {
  slug: string
  name: string
  currentRank: number
  gp: number
  gamesRemaining: number
  gamesInHand: number
  w: number
  otw: number
  sow: number
  otl: number
  l: number
  ties?: number
  row: number // Regulation + OT wins (excludes shootout wins, Rule 213)
  pts: number
  gf: number
  ga: number
  gd: number
  playoffPct: number        // 0..100
  playoffDelta: number | null // vs previous completed matchday
  clinched: boolean         // Mathematically verified "In"
  eliminated: boolean       // Mathematically verified "Out"
  directByePct: number      // 0..100 (Seeds 1..directByeSpots; 0 when no play-in)
  playInPct: number         // 0..100 (Seeds 4..5 in 7-team 5-spot Fall)
  seedPcts: number[]        // Length = teamCount; index 0 = Seed 1 %, etc.
  avgSeed: number           // 1.0..teamCount
  avgSeedDelta: number | null
  bestSeed: number          // Best observed seed (1..teamCount)
  worstSeed: number         // Worst observed seed (1..teamCount)
  strength: number          // Observed regressed strength rating (0..1)
  rawPythPct: number        // Unshrunk PythagenPuck expected win% (for Luck tooltip)
  actualPtsPct: number      // pts / (3 * gp)
  luckDelta: number         // actualPtsPct - rawPythPct
  avgAttendance: number | null
  attendanceTier: AttendanceTier | null
  fullStrength: number      // Attendance-neutral goal-rate de-attended strength (0..1)
  attendanceDelta: number   // fullStrength - strength
  rpi: number
  rpiRank: number
  lastGame: {
    gameId: string
    date: string
    opponentSlug: string
    opponentName: string
    isHome: boolean
    resultLabel: "W" | "OTW" | "SOW" | "OTL" | "SOL" | "L" | "T" | "FFW" | "FFL"
    teamScore: number
    opponentScore: number
  } | null
  nextGame: {
    gameId: string
    date: string
    time: string
    opponentSlug: string
    opponentName: string
    isHome: boolean
  } | null
  whatIfRows: WhatIfRecordRow[]
  whatIfRowsNoOt?: WhatIfRecordRow[]
  /** Postseason advancement probabilities (0..100 stored at 3-decimal round3 precision) */
  roundPcts?: Partial<Record<PlayoffRoundKey, number>>
  /** Championship win probability (0..100 at round3 precision), mirroring roundPcts.winCup */
  winCupPct?: number
}

export interface BigGameImpact {
  gameId: string
  date: string
  time: string
  location: string
  isNextMatchday: boolean
  awaySlug: string
  awayName: string
  homeSlug: string
  homeName: string
  awayWinProb: number // 0..100 pre-game combined win prob
  homeWinProb: number // 0..100
  totalPlayoffSwing: number // Sum of max-min playoff% swing across all teams
  totalSeedSwing: number    // Sum of max-min avg seed swing across all teams
  outcomeSampleCounts: Record<BigGameOutcomeKey, number>
  affectedTeams: Array<{
    slug: string
    name: string
    isParticipant: boolean
    currentPlayoffPct: number
    currentAvgSeed: number
    playoffSwing: number
    seedSwing: number
    bestOutcome: BigGameOutcomeKey
    outcomes: Record<BigGameOutcomeKey, {
      playoffPct: number
      playoffDelta: number
      avgSeed: number
      seedDelta: number
      lowSample: boolean
    }>
  }>
}

export interface WhatIfRecordRow {
  label: string           // e.g., "12–14 pts" or "3–0 (9 pts)"
  minAddedPts: number
  maxAddedPts: number
  minFinalPts: number
  maxFinalPts: number
  playoffPct: number
  avgSeed: number
  bestSeed: number
  worstSeed: number
  simCount: number
  isTailProbe: boolean
}

export interface TimelinePoint {
  date: string            // "Preseason" or "YYYY-MM-DD"
  label: string           // "Start" or "Oct 10"
  gamesCompleted: number
  teams: Record<string, {
    playoffPct: number
    avgSeed: number
    pts: number
    ptsAbove500: number   // pts - 1.5 * gp (BASH 3-2-1 equivalent of SCS p77)
  }>
}
```

## B.2 Optional Additive Database Persistence Schema (Tier 2)

For future archival snapshots or automated weekly notifications, an additive table (`playoff_odds_snapshots`) can be introduced via a standalone script (`scripts/deploy-playoff-odds-schema.ts`) without requiring `db.transaction()`:

```sql
CREATE TABLE IF NOT EXISTS playoff_odds_snapshots (
  season_id TEXT NOT NULL REFERENCES seasons(id) ON DELETE CASCADE,
  mode TEXT NOT NULL,
  state_hash TEXT NOT NULL,
  games_played INTEGER NOT NULL,
  games_remaining INTEGER NOT NULL,
  iterations INTEGER NOT NULL,
  payload JSONB NOT NULL,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (season_id, mode, state_hash)
);

CREATE INDEX IF NOT EXISTS idx_playoff_odds_latest
  ON playoff_odds_snapshots (season_id, mode, computed_at DESC);
```

- **No Transactions Required**: Single-statement `INSERT ... ON CONFLICT (season_id, mode, state_hash) DO UPDATE SET payload = EXCLUDED.payload, computed_at = NOW()` is natively atomic in Postgres over `neon-http`.
- **v1 Zero-Migration Readiness**: Tier 1 computes directly from existing `games`, `seasons`, and `teams` tables in ~160–220 ms and caches via Next.js `unstable_cache` (returning `< 20 ms` on cache hit), so the feature ships immediately with **zero database schema modifications**.

## B.3 Server Data Layer & REST API

### Server Fetcher (`lib/fetch-playoff-odds.ts`)
- Fetches `season` metadata (via cached `getSeasonById` / `getCurrentSeason`) + season regular & playoff `games` (including `bracket_round`, `series_id`, `series_game_number`, retaining `"tbd"` scheduled playoff rows for series-length inference while excluding `seed-*` placeholders), team colors, and per-game dressed boxscore headcounts (`player_game_stats ∪ goalie_game_stats`, distinct `player_id` union where `team_slug IS NOT NULL` and `skaters > 0`, no goalie cap) in a single 3-query `Promise.all` wave (`neon-http` rule compliant).
- Runs `computePlayoffOdds(...)` from `lib/playoff-odds.ts`:
  - Uses an isolated PRNG stream (`bracketRand = createPrng((seed ^ 0x9e3779b9) >>> 0)`) to play out postseason brackets (`resolveBracketPlan`, `simSeries` with closed-form Bo3 $p^2(3-2p)$, and `simulateSeededBracket`) inside the existing MC loop without perturbing regular-season odds or `stateHash` (appending `po:...` entries to `stateHash` only when playoff games are `final` or `live`).
  - Handles all three post-regular-season branches cleanly: completed historical seasons (modern bracket metadata + legacy chronological time-ordered reconstruction), active/live playoffs with partial Bo3 scores and Game-1-only resolved `"tbd"` series, and early-ended/unscheduled fallback.
- Wrapped in split `unstable_cache` buckets (`playoff-odds-active-v7` / `playoff-odds-completed-v7`) inside `lib/cached-page-data.ts` (active seasons `revalidate: 60`, immutable completed seasons `revalidate: 3600`, tags `["seasons", "playoff-odds", "public-page-data"]`), strictly canonicalizing `season` via cached `getSeasonById` / `getCurrentSeason` *before* touching `unstable_cache` so arbitrary query strings cannot amplify cache keys or trigger CPU DoS.
- Exported `revalidatePlayoffOdds()` helper (`lib/revalidate-playoff-odds.ts`) calls `revalidateTag("playoff-odds", { expire: 0 })` for immediate cache expiration after scorekeeper finalization (`app/api/bash/scorekeeper/[id]/finalize/route.ts`), admin schedule edits (`app/api/bash/admin/seasons/[id]/schedule/[gameId]/route.ts`), and daily sync (`app/api/bash/sync/route.ts`, which also persists `games.has_shootout` across both quick and full sync paths so shootout wins are accurately excluded from ROW and SOWG).

### REST API (`app/api/bash/playoff-odds/route.ts`)
- **Endpoint**: `GET /api/bash/playoff-odds?season=<id>&mode=weighted|full_strength|50_50|classic`
- **Validation**: Rejects `season=all` (`400`), invalid `mode` (`400`), and unknown explicit `season` (`404` before touching cache/compute); defaults to current season and `weighted`.
- **Caching Headers**: `Cache-Control: public, s-maxage=60, stale-while-revalidate=120` for active seasons (`s-maxage=3600, stale-while-revalidate=86400` for completed seasons) and explicit error handling via `lib/api-errors.ts`.

### Client SWR Hook (`lib/hockey-data.ts`)
- Add `PLAYOFF_ODDS: 120_000` to `REFRESH` and `PLAYOFF_ODDS: 30_000` to `DEDUPE` in `lib/sync-config.ts`.
- Add `usePlayoffOdds(season?: string, mode: PlayoffOddsMode = "weighted", fallbackData?: PlayoffOddsSnapshot)`:
  - Sets `revalidateOnMount: fallbackData ? false : undefined` (per `AGENTS.md` hydration deduplication rule!).
  - Keeps previous data visible (`keepPreviousData: true`) when switching between `BASH Weighted`, `BASH Full-Strength Adj`, `50/50`, and `SCS Classic` so the table transitions smoothly without flashing a skeleton!

## B.4 Routing, Navigation & Component Architecture

### Routes
1. **`/standings` (`app/standings/page.tsx` + `components/standings-content.tsx`)**:
   - Prefetches `fetchPlayoffOddsPageData(season, mode)` on the server in `Promise.all` alongside `fetchBashData(season)` ONLY when `view === "odds"` (avoiding unnecessary work on normal `/standings` visits, while keeping client tab switches instant via SWR!).
   - Adds 3rd tab button `Playoff Odds` to `StandingsContent`:
     - Uses accessible ARIA `role="tablist"` / `role="tab"` / `aria-selected` with Left/Right arrow keyboard navigation (per `modern-web-guidance` `tabs` guide!).
     - Shallow URL sync via `window.history.replaceState`:
       - `/standings` (default)
       - `/standings?view=h2h&team=<slug>`
       - `/standings?view=odds&mode=weighted|full_strength|50_50|classic` (with optional `&team=<slug>` and `&chart=wheel`; `chart` is stripped when leaving `view=odds`)
2. **`/playoff-odds` (`app/playoff-odds/page.tsx` + `app/playoff-odds/loading.tsx`)**:
   - Dedicated Server Component with `generateMetadata` (*"Playoff Odds | BASH"*), `export const revalidate = 60`, server-side `fetchPlayoffOddsPageData(season, mode)` prefetch, and `PageLoading` skeleton (no duplicate `<SiteHeader />`!).
   - Updates `SiteHeader` (`components/site-header.tsx`) so `/playoff-odds` highlights the `Standings` nav item (keeping header compact at 4 links).
3. **`/about/playoff-odd-calculations` (`app/about/playoff-odd-calculations/page.tsx`)**:
   - Static editorial/blog-style methodology & reproducibility guide linked from the bottom of `PlayoffOddsMethodology` (omitted from top nav; highlights `About` when active). Documents workflow, equations, LOSO/Bayesian calibration tables, Wikipedia/origin concept links, and archived Sports Club Stats sources.

### Frontend Component Tree

```text
components/
├── playoff-odds-page-client.tsx   # Dedicated /playoff-odds page shell (SeasonSelector + PlayoffOddsView + ?chart=wheel URL sync)
├── playoff-odds-view.tsx          # Top-level client orchestrator (SWR, team selector, mode toggle, Season Trends / Championship Wheel tablist, completed-season replay, What-If locks)
├── playoff-odds-filter-bar.tsx    # Top-level Teams & Stats Model selectors (desktop pills + single-row mobile dropdowns)
├── playoff-odds-league-charts.tsx # Default tab: Franchise-colored Points vs. .500 pace (1.5/GP, every-matchday gridlines) & Playoff Odds charts (Playoff Odds stacked above Points pace on mobile, single-row logo legend)
├── playoff-odds-wheel.tsx         # 2nd tab (?chart=wheel): Pure-SVG MoneyPuck-inspired concentric Championship Wheel (powered by lib/playoff-wheel-geometry.ts) with floating slice callouts, 1440x1440 PNG export (BASH crest + Week/date stamp), desktop round panel, and < lg logo-only selector + horizontal path stepper
├── playoff-odds-table.tsx         # Signature Table #1: Playoff %, Cut lines, Seed 1..N heatmap with ± MC tooltip, Summary (Cup %, Avg Seed, Att, Strength, Full Str, RPI)
├── big-games-section.tsx          # Signature Section #2: Upcoming Big Games, 4-outcome table, rooting highlights, What-If outcome & collapsible What-If Attendance buttons (hidden on completed seasons)
├── team-odds-panel.tsx            # Dedicated Team View: 4 tooltipped scorecards, 3 trajectory tabs, What-If finish table (hidden when 0 games left)
└── playoff-odds-methodology.tsx   # Collapsible native <details> disclosure (4 modes, BASH rules, postseason bracket summary, link to /about/playoff-odd-calculations)
```

### Interactive Client-Side "What-If" Simulation Architecture
- Because `lib/playoff-odds.ts` is 100% pure TypeScript with zero Node/DB imports, `playoff-odds-view.tsx` imports `computePlayoffOdds` directly!
- When a user clicks any outcome button or sets a non-neutral `What-If Attendance` tier mismatch on an upcoming game in `BigGamesSection` (e.g., locking `Seals reg win over Loons` or setting `Low` vs `High` bench turnout):
  1. `lockedOutcomes: Record<string, BigGameOutcomeKey>` and/or `attendanceOverrides: Record<string, GameAttendanceOverride>` update in React state (net-neutral overrides such as `Avg` alone or `Low` vs `Low` are filtered out so no redundant simulation runs, and switching to `50_50` or `classic` clears `attendanceOverrides`).
  2. `useMemo` calls `computePlayoffOdds(...)` with synthetic locked games and `gameAttendanceOverrides` at `20,000` iterations (`CLIENT_WHATIF_ITERATIONS`, `~20–30 ms` on main thread—instant!).
  3. Both `PlayoffOddsTable` (showing updated odds + delta vs. real baseline!) and `BigGamesSection` (showing updated conditional impacts for remaining unlocked games!) update immediately.
  4. Clicking **Reset What-If** (or **Reset all picks** in the locked-picks strip) clears What-If overrides and restores the official 100,000-iteration server snapshot.

### Accessibility & Modern Web Guidance Compliance
- **`responsive-table`**: Semantic `<table>`, `<thead>`, `<th scope="col">`, `<th scope="row">`, `aria-sort` on sortable headers, `tabular-nums`, sticky left `Team` column with `overflow-x-auto` wrapper and subtle edge fade, plus a compact mobile `Seeds | Stats` column toggle so mobile users never struggle with 14 cramped columns.
- **`tabs`**: Proper `role="tablist"`, `role="tab"`, `aria-selected`, `aria-controls`, `role="tabpanel"`, roving `tabIndex`, and `ArrowLeft`/`ArrowRight`/`Home`/`End` keyboard navigation for the Standings/H2H/Playoff Odds switcher and Model Mode selector.
- **`content-first-noise-reduction`**: Put the Playoff Odds table and Big Games front and center; tuck full formulas, calibration tables, and tiebreaker rules inside a native `<details><summary>` disclosure (`playoff-odds-methodology.tsx`); avoid decorative clutter and all-caps headings.
- **Navigation & Assets**: Use `IntentLink` for all `/team/[slug]` and `/game/[id]` links; use `<TeamLogo>` (serving pre-optimized WebP assets via `getOptimizedLogoUrl`).

---

## B.5 Testing & Verification Plan

1. **Unit & Mathematical Invariant Tests (`lib/__tests__/playoff-odds.test.ts`)**:
   - Rule 213 tiebreakers: `PTS → ROW (excluding shootout wins!) → 2-way H2H pts% → 3-way circular & subgroup H2H pts% → GD → GF`.
   - Forfeits (`5–0` 3-pt win) & Double Forfeits (`0–5` 0-pt loss to both).
   - Probability conservation: $\sum_t P(\text{playoffs}_t) = \text{playoffSpots} \times 100\%$ and $\sum_t P(\text{seed}_{t, k}) = 100\%$ across all modes (`weighted`, `full_strength`, `50_50`, `classic`).
   - Attendance model & Full-Strength tests (`lib/__tests__/playoff-odds.test.ts`, `tests/fetch-playoff-odds-attendance.test.ts`, `tests/playoff-odds-ui.test.tsx`): goal-rate de-attending preserving `GF + GA`, baseline `stateHash` invariance, Fall vs. Summer thresholds/slopes, 3-query parallel DB wave, `Att`/`Full Str` table rendering, `BASH Full-Strength Adj` model switching, and Big Games `What-If Attendance` overrides.
   - Deterministic reproducibility: identical inputs yield identical outputs.
   - Single-pass Big Games consistency: weighted average of conditional outcome probabilities equals unconditional playoff probability!
   - Unbiased What-If tail probing: enabling tail probes does NOT alter main `playoffPct` or `seedPcts`.
   - Exact clinch & elimination verifier: never labels an unclinched `99.95%` team `clinched = true`, and correctly verifies true mathematical clinches/eliminations.
   - Historical regression test: 2018–2019 BASH Feb 9 snapshot in `classic` mode reproduces archived Sports Club Stats BASH odds (`Landsharks ~96.5%`, `Seals ~3.0%`, `Haze ~0.5%`).
   - Seasonal edge cases: 0 GP pre-season, Summer all-teams-in, completed season, truncated `2019-2020`-style completed season with unplayed games.
2. **Build & Static Checks**:
   - `pnpm test:run`
   - `pnpm lint` (`oxlint --deny-warnings` clean)
   - `pnpm build` (production webpack build + TypeScript strict verification)
3. **End-to-End Browser Verification**:
   - Inspect `/standings?view=odds` and `/playoff-odds` on both Desktop (`1280×900`) and Mobile (`390×844`) against live read-only dev server:
     - Active `bash-2026-2027` season (7 teams, 15/63 final, 5 playoff spots, 1–3 direct bye + 4v5 play-in).
     - Mode switches (`Weighted` → `50/50` → `SCS Classic`).
     - Big Games rooting highlights & Interactive What-If lock/reset flow.
     - Team Drill-Down (Recharts Timeline + What-If finish table).
     - Historical completed season (`2018-2019`) & Summer season (`2026-summer`).
