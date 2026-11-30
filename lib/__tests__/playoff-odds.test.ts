import { describe, it, expect } from "vitest"
import {
  BASH_CALIBRATION,
  computeKenClassicStrength,
  computeWeightedStrength,
  deAttendGameGoals,
  log5,
  resolveBracketPlan,
  resolvePlayoffFormat,
  rankTeamsRule213,
  computePlayoffOdds,
} from "@/lib/playoff-odds"
import type { PlayoffBracketGame, PlayoffSimGame } from "@/lib/playoff-odds-types"

function makeGame(
  overrides: Partial<PlayoffSimGame> & {
    id: string
    date: string
    awaySlug: string
    homeSlug: string
  }
): PlayoffSimGame {
  return {
    time: "9:00am",
    location: "The Lick",
    awayName: overrides.awaySlug.toUpperCase(),
    homeName: overrides.homeSlug.toUpperCase(),
    awayScore: null,
    homeScore: null,
    status: "upcoming",
    isOvertime: false,
    hasShootout: false,
    isForfeit: false,
    ...overrides,
  }
}

/**
 * Generates a compact round-robin season schedule for N teams across R rounds.
 */
function buildSyntheticSeason(
  teamSlugs: string[],
  rounds: number,
  playedDatesCount: number
): PlayoffSimGame[] {
  const games: PlayoffSimGame[] = []
  let gid = 1
  let dayIndex = 0

  for (let r = 0; r < rounds; r++) {
    for (let i = 0; i < teamSlugs.length; i++) {
      for (let j = i + 1; j < teamSlugs.length; j++) {
        const home = (r + i + j) % 2 === 0 ? teamSlugs[i] : teamSlugs[j]
        const away = home === teamSlugs[i] ? teamSlugs[j] : teamSlugs[i]
        const matchday = Math.floor(dayIndex / 3)
        const month = 10 + Math.floor(matchday / 4)
        const day = 1 + (matchday % 4) * 7
        const year = month > 12 ? 2027 : 2026
        const normMonth = month > 12 ? month - 12 : month
        const date = `${year}-${String(normMonth).padStart(2, "0")}-${String(day).padStart(2, "0")}`
        const isFinal = matchday < playedDatesCount

        // Give earlier teams in teamSlugs slightly stronger deterministic results
        const awayStrengthIdx = teamSlugs.indexOf(away)
        const homeStrengthIdx = teamSlugs.indexOf(home)
        let awayScore: number | null = null
        let homeScore: number | null = null
        let isOvertime = false
        let hasShootout = false

        if (isFinal) {
          if (awayStrengthIdx < homeStrengthIdx) {
            awayScore = 5
            homeScore = 3
          } else if (homeStrengthIdx < awayStrengthIdx) {
            homeScore = 4
            awayScore = 3
            isOvertime = gid % 3 === 0
            hasShootout = gid % 6 === 0
          } else {
            homeScore = 3
            awayScore = 2
          }
        }

        games.push(
          makeGame({
            id: `g${gid++}`,
            date,
            awaySlug: away,
            homeSlug: home,
            awayScore,
            homeScore,
            status: isFinal ? "final" : "upcoming",
            isOvertime,
            hasShootout,
          })
        )
        dayIndex++
      }
    }
  }
  return games
}

describe("Playoff Odds Engine — Format & Strength Models", () => {
  it("resolves playoff formats accurately for 7-team Fall, 6-team Fall, Summer, and historical overrides", () => {
    const fall7 = resolvePlayoffFormat({
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 5,
      teamCount: 7,
      actualPlayoffTeamCount: 0,
    })
    expect(fall7).toEqual({
      teamCount: 7,
      playoffSpots: 5,
      directByeSpots: 3,
      hasPlayIn: true,
      allTeamsQualify: false,
    })

    const fall6 = resolvePlayoffFormat({
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 4,
      teamCount: 6,
      actualPlayoffTeamCount: 0,
    })
    expect(fall6).toEqual({
      teamCount: 6,
      playoffSpots: 4,
      directByeSpots: 0,
      hasPlayIn: false,
      allTeamsQualify: false,
    })

    const summer6 = resolvePlayoffFormat({
      seasonType: "summer",
      seasonStatus: "completed",
      configuredPlayoffTeams: 4, // legacy schema default
      teamCount: 6,
      actualPlayoffTeamCount: 6,
    })
    expect(summer6).toEqual({
      teamCount: 6,
      playoffSpots: 6,
      directByeSpots: 0,
      hasPlayIn: false,
      allTeamsQualify: true,
    })

    const historical2018 = resolvePlayoffFormat({
      seasonType: "fall",
      seasonStatus: "completed",
      configuredPlayoffTeams: 4, // legacy DB default before playoff_teams column
      teamCount: 7,
      actualPlayoffTeamCount: 5,
    })
    expect(historical2018.playoffSpots).toBe(5)
    expect(historical2018.hasPlayIn).toBe(true)
    expect(historical2018.directByeSpots).toBe(3)

    // Active Summer (>4 teams) and active 7-team Fall with Postgres schema default playoff_teams = 4
    const activeSummerDefault = resolvePlayoffFormat({
      seasonType: "summer",
      seasonStatus: "active",
      configuredPlayoffTeams: 4,
      teamCount: 6,
      actualPlayoffTeamCount: 0,
    })
    expect(activeSummerDefault.allTeamsQualify).toBe(true)
    expect(activeSummerDefault.playoffSpots).toBe(6)

    const activeFall7Default = resolvePlayoffFormat({
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 4,
      teamCount: 7,
      actualPlayoffTeamCount: 0,
    })
    expect(activeFall7Default.playoffSpots).toBe(5)
    expect(activeFall7Default.hasPlayIn).toBe(true)
    expect(activeFall7Default.directByeSpots).toBe(3)

    // Active 7-team Fall season after the 4v5 Play-In game finalizes (actualPlayoffTeamCount >= 2 while still active)
    const activeFall7MidPlayoffs = resolvePlayoffFormat({
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 4,
      teamCount: 7,
      actualPlayoffTeamCount: 2,
    })
    expect(activeFall7MidPlayoffs.playoffSpots).toBe(5)
    expect(activeFall7MidPlayoffs.hasPlayIn).toBe(true)
    expect(activeFall7MidPlayoffs.directByeSpots).toBe(3)
  })

  it("reproduces Ken Roberts's exact p225 regression formula from archived 2018-2019 BASH page", () => {
    // Verified against archived BayAreaStreetHockey.html (Feb 18, 2019):
    // Kings: 27 pts in 11 GP (7 rem) -> .737
    expect(computeKenClassicStrength(27, 11, 7)).toBeCloseTo(0.737, 3)
    // Red Army: 22 pts in 11 GP (7 rem) -> .624
    expect(computeKenClassicStrength(22, 11, 7)).toBeCloseTo(0.624, 3)
    // Landsharks: 14 pts in 12 GP (6 rem) -> .415
    expect(computeKenClassicStrength(14, 12, 6)).toBeCloseTo(0.415, 3)
    // Seals: 6 pts in 11 GP (7 rem) -> .263
    expect(computeKenClassicStrength(6, 11, 7)).toBeCloseTo(0.263, 3)
    // Haze: 4 pts in 11 GP (7 rem) -> .218
    expect(computeKenClassicStrength(4, 11, 7)).toBeCloseTo(0.218, 3)
    // 0 GP -> exactly 0.500
    expect(computeKenClassicStrength(0, 0, 18)).toBe(0.5)
  })

  it("computes BASH-calibrated PythagenPuck + Empirical Bayes shrinkage & symmetric Log5", () => {
    const neutral = computeWeightedStrength(0, 0, 0, BASH_CALIBRATION.fall)
    expect(neutral.strength).toBe(0.5)
    expect(neutral.rawPythPct).toBe(0.5)

    // Dominant goal differential shrinks gently toward 0.500 early in the season
    // (with pre-ratio Gamma-Poisson goal shrinkage + post-ratio EB shrinkage)
    const earlyHot = computeWeightedStrength(20, 8, 4, BASH_CALIBRATION.fall)
    expect(earlyHot.rawPythPct).toBeGreaterThan(0.6)
    expect(earlyHot.strength).toBeLessThan(earlyHot.rawPythPct)
    expect(earlyHot.strength).toBeGreaterThan(0.55)

    // Shutout in 1 game (3-0) must NOT produce an extreme >0.85 rawPythPct thanks to pre-ratio prior
    const oneGameShutout = computeWeightedStrength(3, 0, 1, BASH_CALIBRATION.fall)
    expect(oneGameShutout.rawPythPct).toBeLessThan(0.7)
    expect(oneGameShutout.strength).toBeLessThan(0.6)

    // Symmetry & zero HFA in Log5
    expect(log5(0.5, 0.5)).toBe(0.5)
    expect(log5(0.65, 0.4) + log5(0.4, 0.65)).toBeCloseTo(1.0, 10)
  })
})

describe("Playoff Odds Engine — Official BASH Rule 213 Tiebreakers", () => {
  it("breaks ties in strict order: PTS -> ROW (excluding SO wins) -> H2H pts% -> GD -> GF", () => {
    // 4 teams all tied on 6 points:
    // Team 0: 2 Reg wins (ROW=2) -> should be #1
    // Team 1: 1 Reg + 1 OT + 1 RegL? Wait: 3+2+1=6 pts, ROW=2 (beats Team 0 on H2H!) -> let's test clearly!
    // Let's test 2-way ROW separating OT win from SO win:
    const pts = Int16Array.from([5, 5])
    const row = Int16Array.from([2, 1]) // Team 0: 1 RegW + 1 OTW (ROW=2); Team 1: 1 RegW + 1 SOW (ROW=1)
    const gd = Int16Array.from([1, 10]) // Team 1 has huge GD, should STILL lose on ROW!
    const gf = Int16Array.from([5, 20])
    const h2hPts = Int16Array.from([0, 0, 0, 0])
    const h2hGames = Int16Array.from([0, 0, 0, 0])
    const tiebreakRand = Float64Array.from([0.2, 0.8])

    const order = rankTeamsRule213(2, pts, row, gd, gf, h2hPts, h2hGames, tiebreakRand)
    expect(Array.from(order)).toEqual([0, 1])
  })

  it("resolves 2-way and 3-way H2H percentage of available points recursively", () => {
    // 3 teams tied at 9 PTS and 3 ROW:
    // H2H games among {0, 1, 2}:
    // Team 0 beat Team 1 (3-0) and beat Team 2 (3-0) -> 6/6 = 1.000 -> Seed 1
    // Team 1 lost to Team 0 (0-3) and beat Team 2 (2-1 OT) -> 2/6 = 0.333 -> Seed 2
    // Team 2 lost to Team 0 (0-3) and lost to Team 1 (1-2 OT) -> 1/6 = 0.167 -> Seed 3
    // Give Team 2 the best overall GD to prove H2H overrides GD!
    const T = 3
    const pts = Int16Array.from([9, 9, 9])
    const row = Int16Array.from([3, 3, 3])
    const gd = Int16Array.from([-2, 0, 15])
    const gf = Int16Array.from([10, 12, 30])
    const h2hPts = new Int16Array(T * T)
    const h2hGames = new Int16Array(T * T)

    // 0 beat 1 reg
    h2hPts[0 * T + 1] = 3; h2hPts[1 * T + 0] = 0; h2hGames[0 * T + 1] = 1; h2hGames[1 * T + 0] = 1
    // 0 beat 2 reg
    h2hPts[0 * T + 2] = 3; h2hPts[2 * T + 0] = 0; h2hGames[0 * T + 2] = 1; h2hGames[2 * T + 0] = 1
    // 1 beat 2 OT
    h2hPts[1 * T + 2] = 2; h2hPts[2 * T + 1] = 1; h2hGames[1 * T + 2] = 1; h2hGames[2 * T + 1] = 1

    const order = rankTeamsRule213(T, pts, row, gd, gf, h2hPts, h2hGames, Float64Array.from([0.1, 0.2, 0.3]))
    expect(Array.from(order)).toEqual([0, 1, 2])
  })

  it("falls through circular 3-way H2H ties to GD and recursively re-runs 2-way H2H when one team separates", () => {
    // Case A: Circular 3-way tie (all 3/6 = 0.500 H2H) falls through to GD (8 > 5 > 2)
    const T = 3
    const pts = Int16Array.from([9, 9, 9])
    const row = Int16Array.from([3, 3, 3])
    const gd = Int16Array.from([2, 8, 5])
    const gf = Int16Array.from([10, 10, 10])
    const h2hPts = new Int16Array(T * T)
    const h2hGames = new Int16Array(T * T)
    h2hPts[0 * T + 1] = 3; h2hGames[0 * T + 1] = 1; h2hGames[1 * T + 0] = 1
    h2hPts[1 * T + 2] = 3; h2hGames[1 * T + 2] = 1; h2hGames[2 * T + 1] = 1
    h2hPts[2 * T + 0] = 3; h2hGames[2 * T + 0] = 1; h2hGames[0 * T + 2] = 1

    const orderCircular = rankTeamsRule213(T, pts, row, gd, gf, h2hPts, h2hGames, Float64Array.from([0.9, 0.1, 0.5]))
    expect(Array.from(orderCircular)).toEqual([1, 2, 0])

    // Case B: True recursive 3-way -> 2-way narrowing!
    // Team 0 sweeps both 1 & 2 (6/6 = 1.0 -> #1).
    // Teams 1 & 2 play each other TWICE (1 wins reg 3-0, then 1 wins OT 2-1 -> wait: to tie in 3-way H2H,
    // let 0 beat 1 (3-0) and 0 beat 2 (2-1 OT -> 2 gets 1 pt!), and 1 beat 2 (2-1 OT -> 1 gets 2 pts, 2 gets 1 pt):
    // 3-way H2H totals: Team 0 = 5/6 (0.833) -> #1; Team 1 = 2/6 (0.333); Team 2 = 2/6 (0.333) -> TIED!
    // Recursive 2-way H2H between {1, 2}: Team 1 has 2/3 (0.667) vs Team 2 has 1/3 (0.333) -> Team 1 beats Team 2
    // EVEN THOUGH Team 2 has much higher GD (+20 vs -5)!
    const gdNarrow = Int16Array.from([0, -5, 20])
    const h2hPtsN = new Int16Array(T * T)
    const h2hGamesN = new Int16Array(T * T)
    // 0 beat 1 reg (3-0)
    h2hPtsN[0 * T + 1] = 3; h2hPtsN[1 * T + 0] = 0; h2hGamesN[0 * T + 1] = 1; h2hGamesN[1 * T + 0] = 1
    // 0 beat 2 OT (2-1)
    h2hPtsN[0 * T + 2] = 2; h2hPtsN[2 * T + 0] = 1; h2hGamesN[0 * T + 2] = 1; h2hGamesN[2 * T + 0] = 1
    // 1 beat 2 OT (2-1)
    h2hPtsN[1 * T + 2] = 2; h2hPtsN[2 * T + 1] = 1; h2hGamesN[1 * T + 2] = 1; h2hGamesN[2 * T + 1] = 1

    const orderNarrow = rankTeamsRule213(T, pts, row, gdNarrow, gf, h2hPtsN, h2hGamesN, Float64Array.from([0.1, 0.2, 0.9]))
    expect(Array.from(orderNarrow)).toEqual([0, 1, 2])
  })

  it("handles forfeits and double forfeits accurately per Rule 208", () => {
    const games: PlayoffSimGame[] = [
      // Single forfeit: team A wins 5-0 (3 pts, +5 GD, ROW +1)
      makeGame({ id: "g1", date: "2026-10-10", awaySlug: "a", homeSlug: "b", awayScore: 5, homeScore: 0, status: "final", isForfeit: true }),
      // Double forfeit: 0-0 with isForfeit=true -> both get 0 pts, 0-5 loss (ga += 5, gd -= 5)
      makeGame({ id: "g2", date: "2026-10-17", awaySlug: "c", homeSlug: "d", awayScore: 0, homeScore: 0, status: "final", isForfeit: true }),
      // Regular game so C and D aren't identical
      makeGame({ id: "g3", date: "2026-10-24", awaySlug: "a", homeSlug: "c", awayScore: 4, homeScore: 2, status: "final" }),
      makeGame({ id: "g4", date: "2026-10-24", awaySlug: "b", homeSlug: "d", awayScore: 3, homeScore: 2, status: "final", isOvertime: true, hasShootout: true }),
    ]

    const snap = computePlayoffOdds({
      seasonId: "test-forfeit",
      seasonName: "Test Forfeit",
      seasonType: "fall",
      seasonStatus: "completed",
      configuredPlayoffTeams: 2,
      games,
      mode: "weighted",
      iterations: 1000,
    })

    const bySlug = Object.fromEntries(snap.teams.map((t) => [t.slug, t]))
    expect(bySlug.a.pts).toBe(6)
    expect(bySlug.a.gd).toBe(7) // +5 forfeit +2 reg
    expect(bySlug.a.row).toBe(2)

    expect(bySlug.b.pts).toBe(2) // SOW
    expect(bySlug.b.sow).toBe(1)
    expect(bySlug.b.row).toBe(0) // Shootout win does NOT count toward ROW!

    expect(bySlug.c.pts).toBe(0)
    expect(bySlug.c.l).toBe(2)
    expect(bySlug.c.ga).toBe(9) // 5 from double forfeit + 4 from reg
    expect(bySlug.c.gd).toBe(-7)

    expect(bySlug.d.pts).toBe(1) // SOL
    expect(bySlug.d.ga).toBe(8) // 5 from double forfeit + 3 from SO
  })
})

describe("Playoff Odds Engine — Monte Carlo Invariants, Big Games & Tail Probing", () => {
  const teams7 = ["kings", "yetis", "red-army", "rink-rats", "landsharks", "seals", "haze"]
  const midSeasonGames = buildSyntheticSeason(teams7, 2, 7) // 21 final, 21 upcoming across 7 teams

  it("conserves probabilities (sum of Playoff % = spots*100; every seed col = 100%) and is deterministic", () => {
    for (const mode of ["weighted", "full_strength", "50_50", "classic"] as const) {
      const snap1 = computePlayoffOdds({
        seasonId: "test-7",
        seasonName: "Test 7-Team Fall",
        seasonType: "fall",
        seasonStatus: "active",
        configuredPlayoffTeams: 5,
        games: midSeasonGames,
        mode,
        iterations: 20_000,
      })
      const snap2 = computePlayoffOdds({
        seasonId: "test-7",
        seasonName: "Test 7-Team Fall",
        seasonType: "fall",
        seasonStatus: "active",
        configuredPlayoffTeams: 5,
        games: midSeasonGames,
        mode,
        iterations: 20_000,
      })

      // Bit-identical determinism
      expect(snap1.stateHash).toBe(snap2.stateHash)
      expect(snap1.teams.map((t) => t.playoffPct)).toEqual(snap2.teams.map((t) => t.playoffPct))
      expect(snap1.teams.map((t) => t.seedPcts)).toEqual(snap2.teams.map((t) => t.seedPcts))

      // Sum of Playoff % = 5 * 100 = 500
      const playoffSum = snap1.teams.reduce((s, t) => s + t.playoffPct, 0)
      expect(playoffSum).toBeCloseTo(500, 0)

      // Every seed column sums to 100%
      for (let seedIdx = 0; seedIdx < 7; seedIdx++) {
        const colSum = snap1.teams.reduce((s, t) => s + t.seedPcts[seedIdx], 0)
        expect(colSum).toBeCloseTo(100, 0)
      }

      // Every team's own seed percentages sum to 100%
      for (const team of snap1.teams) {
        const rowSum = team.seedPcts.reduce((s, p) => s + p, 0)
        expect(rowSum).toBeCloseTo(100, 0)
        // Playoff % equals sum of top 5 seed percentages
        const top5 = team.seedPcts.slice(0, 5).reduce((s, p) => s + p, 0)
        expect(team.playoffPct).toBeCloseTo(top5, 0)
      }
    }
  })

  it("satisfies Law of Total Probability in Single-Pass Big Games and keeps tail probing isolated", () => {
    const snap = computePlayoffOdds({
      seasonId: "test-bg",
      seasonName: "Test Big Games",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 5,
      games: midSeasonGames,
      mode: "weighted",
      iterations: 25_000,
    })

    expect(snap.bigGames.length).toBeGreaterThan(0)
    // Sorted descending by totalPlayoffSwing
    for (let i = 1; i < snap.bigGames.length; i++) {
      expect(snap.bigGames[i - 1].totalPlayoffSwing).toBeGreaterThanOrEqual(
        snap.bigGames[i].totalPlayoffSwing - 0.001
      )
    }

    // Law of total probability: sum_o (count(o)/N * P(in|o)) == P(in)
    for (const bg of snap.bigGames) {
      const totalSamples =
        bg.outcomeSampleCounts.away_reg +
        bg.outcomeSampleCounts.away_ot +
        bg.outcomeSampleCounts.home_ot +
        bg.outcomeSampleCounts.home_reg
      expect(totalSamples).toBe(25_000)

      for (const aff of bg.affectedTeams) {
        const reconstructed =
          (bg.outcomeSampleCounts.away_reg * aff.outcomes.away_reg.playoffPct +
            bg.outcomeSampleCounts.away_ot * aff.outcomes.away_ot.playoffPct +
            bg.outcomeSampleCounts.home_ot * aff.outcomes.home_ot.playoffPct +
            bg.outcomeSampleCounts.home_reg * aff.outcomes.home_reg.playoffPct) /
          totalSamples
        expect(reconstructed).toBeCloseTo(aff.currentPlayoffPct, 0)
      }
    }

    // Verify tail-probe isolation: running without tail probing must yield IDENTICAL main probabilities
    const snapNoTail = computePlayoffOdds({
      seasonId: "test-bg",
      seasonName: "Test Big Games",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 5,
      games: midSeasonGames,
      mode: "weighted",
      iterations: 25_000,
      includeTailProbes: false,
    })
    expect(snap.teams.map((t) => t.playoffPct)).toEqual(snapNoTail.teams.map((t) => t.playoffPct))
    expect(snap.teams.map((t) => t.seedPcts)).toEqual(snapNoTail.teams.map((t) => t.seedPcts))
  })

  it("verifies mathematical clinches & eliminations without false positives", () => {
    // 4 teams, top 2 qualify. 1 game remaining each:
    // A: 12 pts, B: 9 pts, C: 2 pts, D: 1 pt -> A & B strictly clinched, C & D strictly eliminated!
    const games: PlayoffSimGame[] = [
      makeGame({ id: "g1", date: "2026-10-10", awaySlug: "a", homeSlug: "c", awayScore: 5, homeScore: 1, status: "final" }),
      makeGame({ id: "g2", date: "2026-10-10", awaySlug: "b", homeSlug: "d", awayScore: 4, homeScore: 1, status: "final" }),
      makeGame({ id: "g3", date: "2026-10-17", awaySlug: "a", homeSlug: "d", awayScore: 5, homeScore: 0, status: "final" }),
      makeGame({ id: "g4", date: "2026-10-17", awaySlug: "b", homeSlug: "c", awayScore: 4, homeScore: 2, status: "final" }),
      makeGame({ id: "g5", date: "2026-10-24", awaySlug: "a", homeSlug: "b", awayScore: 3, homeScore: 1, status: "final" }),
      makeGame({ id: "g6", date: "2026-10-24", awaySlug: "c", homeSlug: "d", awayScore: 3, homeScore: 2, status: "final", isOvertime: true }),
      makeGame({ id: "g7", date: "2026-10-31", awaySlug: "a", homeSlug: "c", awayScore: 4, homeScore: 0, status: "final" }),
      makeGame({ id: "g8", date: "2026-10-31", awaySlug: "b", homeSlug: "d", awayScore: 3, homeScore: 0, status: "final" }),
      // 2 upcoming games:
      makeGame({ id: "g9", date: "2026-11-07", awaySlug: "a", homeSlug: "b", status: "upcoming" }),
      makeGame({ id: "g10", date: "2026-11-07", awaySlug: "c", homeSlug: "d", status: "upcoming" }),
    ]

    const snap = computePlayoffOdds({
      seasonId: "test-clinch",
      seasonName: "Test Clinch",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "weighted",
      iterations: 5_000,
    })

    const bySlug = Object.fromEntries(snap.teams.map((t) => [t.slug, t]))
    expect(bySlug.a.clinched).toBe(true)
    expect(bySlug.a.eliminated).toBe(false)
    expect(bySlug.b.clinched).toBe(true)
    expect(bySlug.c.eliminated).toBe(true)
    expect(bySlug.d.eliminated).toBe(true)

    // Edge case 1: Two completely deadlocked finished teams (Draw Lots ~50/50) while another game remains
    // must NOT be falsely marked clinched/eliminated by alphabetical slug order!
    const drawLotsGames: PlayoffSimGame[] = [
      // a & b each finish 1-1 with identical 3 pts, 1 ROW, 0 GD, 4 GF and split H2H 1-1 (3-1 each)
      makeGame({ id: "d1", date: "2026-10-10", awaySlug: "a", homeSlug: "b", awayScore: 3, homeScore: 1, status: "final" }),
      makeGame({ id: "d2", date: "2026-10-17", awaySlug: "b", homeSlug: "a", awayScore: 3, homeScore: 1, status: "final" }),
      // c & d have 1 upcoming game left; c already has 6 pts (clinched #1), d has 0 pts (eliminated #4)
      makeGame({ id: "d3", date: "2026-10-10", awaySlug: "c", homeSlug: "d", awayScore: 5, homeScore: 0, status: "final" }),
      makeGame({ id: "d4", date: "2026-10-17", awaySlug: "c", homeSlug: "d", awayScore: 5, homeScore: 0, status: "final" }),
      makeGame({ id: "d5", date: "2026-10-24", awaySlug: "c", homeSlug: "d", status: "upcoming" }),
    ]
    const drawSnap = computePlayoffOdds({
      seasonId: "test-draw-lots",
      seasonName: "Draw Lots",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games: drawLotsGames,
      mode: "50_50",
      iterations: 4_000,
      includeTimeline: false,
    })
    const drawBySlug = Object.fromEntries(drawSnap.teams.map((t) => [t.slug, t]))
    expect(drawBySlug.c.clinched).toBe(true)
    expect(drawBySlug.a.clinched).toBe(false)
    expect(drawBySlug.a.eliminated).toBe(false)
    expect(drawBySlug.b.clinched).toBe(false)
    expect(drawBySlug.b.eliminated).toBe(false)
    expect(drawBySlug.a.playoffPct).toBeGreaterThan(45)
    expect(drawBySlug.a.playoffPct).toBeLessThan(55)

    // Same Draw-Lots deadlock when 0 games remain (e.g., final unrelated game locked in What-If or finished)
    // must STILL assign exact 50/50 odds and NOT falsely mark alphabetical winner as clinched/eliminated!
    const drawZeroRemSnap = computePlayoffOdds({
      seasonId: "test-draw-lots-zero",
      seasonName: "Draw Lots Zero Rem",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games: drawLotsGames,
      mode: "50_50",
      iterations: 2_000,
      includeTimeline: false,
      lockedOutcomes: { d5: "away_reg" },
    })
    const drawZeroBySlug = Object.fromEntries(drawZeroRemSnap.teams.map((t) => [t.slug, t]))
    expect(drawZeroBySlug.c.clinched).toBe(true)
    expect(drawZeroBySlug.d.eliminated).toBe(true)
    expect(drawZeroBySlug.a.clinched).toBe(false)
    expect(drawZeroBySlug.a.eliminated).toBe(false)
    expect(drawZeroBySlug.b.clinched).toBe(false)
    expect(drawZeroBySlug.b.eliminated).toBe(false)
    // The locked result's margin is simulated (it could matter for GD tiebreaks), so a/b odds come
    // from Monte Carlo rather than the zero-remaining exact path: symmetric within MC error.
    expect(Math.abs(drawZeroBySlug.a.playoffPct - 50)).toBeLessThan(4)
    expect(Math.abs(drawZeroBySlug.a.playoffPct + drawZeroBySlug.b.playoffPct - 100)).toBeLessThan(0.2)

    // Edge case 2: Subset point-pool clinch where 2 rivals individually have maxPts >= tMinPts
    // (spots = 2, contenders = {b, c} -> length 2 >= 2), BUT b & c play EACH OTHER in the only
    // remaining game so at most ONE of them can reach tMinPts! Thus team `a` is strictly clinched.
    const poolGames: PlayoffSimGame[] = [
      makeGame({ id: "p1", date: "2026-10-10", awaySlug: "a", homeSlug: "b", awayScore: 4, homeScore: 1, status: "final" }),
      makeGame({ id: "p2", date: "2026-10-10", awaySlug: "a", homeSlug: "c", awayScore: 4, homeScore: 1, status: "final" }),
      makeGame({ id: "p3", date: "2026-10-17", awaySlug: "b", homeSlug: "c", awayScore: 3, homeScore: 1, status: "final" }),
      makeGame({ id: "p4", date: "2026-10-17", awaySlug: "c", homeSlug: "b", awayScore: 3, homeScore: 1, status: "final" }),
      // a = 6 pts (0 rem), b = 3 pts (1 rem vs c), c = 3 pts (1 rem vs b):
      // neededPts for {b, c} to both reach 6 = (6-3)+(6-3) = 6, but 1 shared game yields only 3 pts!
      makeGame({ id: "p5", date: "2026-10-24", awaySlug: "b", homeSlug: "c", status: "upcoming" }),
    ]
    const poolSnap = computePlayoffOdds({
      seasonId: "test-pool",
      seasonName: "Pool Clinch",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games: poolGames,
      mode: "50_50",
      iterations: 2_000,
      includeTimeline: false,
    })
    const poolBySlug = Object.fromEntries(poolSnap.teams.map((t) => [t.slug, t]))
    expect(poolBySlug.a.clinched).toBe(true)
    expect(poolBySlug.a.playoffPct).toBe(100)
  })

  it("orders same-day doubleheaders chronologically by time and caps gamesInHand at gamesRemaining", () => {
    const doubleheaderGames: PlayoffSimGame[] = [
      // Note IDs intentionally reverse time order ("g10" < "g9" lexicographically!)
      makeGame({ id: "g10", date: "2026-10-10", time: "1:00pm", awaySlug: "a", homeSlug: "b", awayScore: 5, homeScore: 1, status: "final" }),
      makeGame({ id: "g9", date: "2026-10-10", time: "9:00am", awaySlug: "a", homeSlug: "c", awayScore: 2, homeScore: 4, status: "final" }),
      makeGame({ id: "g20", date: "2026-10-17", time: "1:00pm", awaySlug: "b", homeSlug: "a", status: "upcoming" }),
      makeGame({ id: "g3", date: "2026-10-17", time: "9:00am", awaySlug: "c", homeSlug: "a", status: "upcoming" }),
    ]
    const snap = computePlayoffOdds({
      seasonId: "test-dh",
      seasonName: "Doubleheader",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games: doubleheaderGames,
      mode: "weighted",
      iterations: 1_000,
      includeTimeline: false,
    })
    const teamA = snap.teams.find((t) => t.slug === "a")!
    // Last game must be the 1:00pm game (g10), NOT 9:00am (g9)
    expect(teamA.lastGame?.gameId).toBe("g10")
    // Next game must be the 9:00am game (g3), NOT 1:00pm (g20)
    expect(teamA.nextGame?.gameId).toBe("g3")

    // On a completed early-ended season with unequal GP, finished teams must have 0 gamesInHand
    const earlySnap = computePlayoffOdds({
      seasonId: "test-early-gih",
      seasonName: "Early End",
      seasonType: "fall",
      seasonStatus: "completed",
      configuredPlayoffTeams: 2,
      games: doubleheaderGames,
      mode: "weighted",
      iterations: 1_000,
      includeTimeline: false,
    })
    expect(earlySnap.endedEarly).toBe(true)
    expect(earlySnap.teams.every((t) => t.gamesInHand === 0)).toBe(true)
  })

  it("keeps team strengths stable under What-If lockedOutcomes (zero strength drift)", () => {
    const firstUpcoming = midSeasonGames.find((g) => g.status === "upcoming")!
    const base = computePlayoffOdds({
      seasonId: "test-whatif",
      seasonName: "Test What-If",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 5,
      games: midSeasonGames,
      mode: "weighted",
      iterations: 10_000,
      includeTimeline: false,
    })

    const locked = computePlayoffOdds({
      seasonId: "test-whatif",
      seasonName: "Test What-If",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 5,
      games: midSeasonGames,
      mode: "weighted",
      iterations: 10_000,
      includeTimeline: false,
      lockedOutcomes: { [firstUpcoming.id]: "away_reg" },
    })

    expect(locked.gamesPlayed).toBe(base.gamesPlayed + 1)
    expect(locked.gamesRemaining).toBe(base.gamesRemaining - 1)
    const baseAway = base.teams.find((t) => t.slug === firstUpcoming.awaySlug)!
    const lockedAway = locked.teams.find((t) => t.slug === firstUpcoming.awaySlug)!
    expect(lockedAway.pts).toBe(baseAway.pts + 3)
    // Underlying strength, luck, and lastGame must stay anchored to real completed games (zero What-If leakage)
    expect(lockedAway.strength).toBe(baseAway.strength)
    expect(lockedAway.actualPtsPct).toBe(baseAway.actualPtsPct)
    expect(lockedAway.luckDelta).toBe(baseAway.luckDelta)
    expect(lockedAway.lastGame).toEqual(baseAway.lastGame)
  })

  it("handles edge cases: 0 GP pre-season, completed season, truncated season, and Summer all-in", () => {
    // 1. Pre-season (0 GP)
    const preSeasonGames = buildSyntheticSeason(["a", "b", "c", "d", "e", "f"], 1, 0)
    const preSnap = computePlayoffOdds({
      seasonId: "pre",
      seasonName: "Preseason",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 4,
      games: preSeasonGames,
      mode: "weighted",
      iterations: 10_000,
    })
    expect(preSnap.gamesPlayed).toBe(0)
    expect(preSnap.teams.every((t) => t.strength === 0.5)).toBe(true)
    expect(preSnap.teams.every((t) => t.playoffPct > 55 && t.playoffPct < 78)).toBe(true)

    // 2. Completed season
    const doneGames = buildSyntheticSeason(["a", "b", "c", "d"], 1, 10)
    const doneSnap = computePlayoffOdds({
      seasonId: "done",
      seasonName: "Completed",
      seasonType: "fall",
      seasonStatus: "completed",
      configuredPlayoffTeams: 2,
      games: doneGames,
      mode: "weighted",
      iterations: 5_000,
    })
    expect(doneSnap.gamesRemaining).toBe(0)
    expect(doneSnap.bigGames).toHaveLength(0)
    expect(doneSnap.teams.filter((t) => t.clinched)).toHaveLength(2)
    expect(doneSnap.teams.filter((t) => t.eliminated)).toHaveLength(2)
    expect(doneSnap.timeline.length).toBeGreaterThan(1)

    // 3. Truncated completed season (like 2019-2020 COVID cutoff)
    const covidGames = buildSyntheticSeason(["a", "b", "c", "d"], 2, 2)
    const covidSnap = computePlayoffOdds({
      seasonId: "2019-2020",
      seasonName: "2019-2020",
      seasonType: "fall",
      seasonStatus: "completed",
      configuredPlayoffTeams: 2,
      games: covidGames,
      mode: "weighted",
      iterations: 5_000,
    })
    expect(covidSnap.endedEarly).toBe(true)
    expect(covidSnap.bigGames).toHaveLength(0)

    // 4. Summer all-teams-qualify
    const summerGames = buildSyntheticSeason(["a", "b", "c", "d", "e"], 2, 2)
    const summerSnap = computePlayoffOdds({
      seasonId: "2026-summer",
      seasonName: "2026 Summer",
      seasonType: "summer",
      seasonStatus: "active",
      configuredPlayoffTeams: 5,
      games: summerGames,
      mode: "weighted",
      iterations: 10_000,
    })
    expect(summerSnap.format.allTeamsQualify).toBe(true)
    expect(summerSnap.teams.every((t) => t.playoffPct === 100 && t.clinched)).toBe(true)
    expect(summerSnap.bigGames.length).toBeGreaterThan(0)
    for (let i = 1; i < summerSnap.bigGames.length; i++) {
      expect(summerSnap.bigGames[i - 1].totalSeedSwing).toBeGreaterThanOrEqual(
        summerSnap.bigGames[i].totalSeedSwing - 0.001
      )
    }
  })

  it("verifies exact max-flow clinch on the 7-team 5-spot counterexample where simple pool checks leak", () => {
    // 7 teams, 5 playoff spots:
    // t0, t1, t2 each have 36 pts (12 wins); t3 has 0 pts; t4 has 24 pts (8 wins);
    // t5 & t6 each have 21 pts (7 wins). Remaining games: (t0,t1), (t2,t3), (t5,t6).
    // Only 1 of {t5, t6} can reach 24 pts (since they play each other), so at most 4 rivals
    // {t0, t1, t2, winner(t5,t6)} can reach t4's 24 pts -> t4 MUST be mathematically clinched!
    const games: PlayoffSimGame[] = []
    let gid = 1
    const addWins = (winner: string, loser: string, count: number) => {
      for (let i = 0; i < count; i++) {
        games.push(
          makeGame({
            id: `mf-${gid++}`,
            date: "2026-10-10",
            awaySlug: winner,
            homeSlug: loser,
            awayScore: 4,
            homeScore: 1,
            status: "final",
          })
        )
      }
    }
    addWins("t0", "t3", 12) // t0=36
    addWins("t1", "t3", 12) // t1=36
    addWins("t2", "t3", 12) // t2=36
    addWins("t4", "t3", 8)  // t4=24
    addWins("t5", "t3", 7)  // t5=21
    addWins("t6", "t3", 7)  // t6=21
    games.push(
      makeGame({ id: "mf-u1", date: "2026-10-24", awaySlug: "t0", homeSlug: "t1", status: "upcoming" }),
      makeGame({ id: "mf-u2", date: "2026-10-24", awaySlug: "t2", homeSlug: "t3", status: "upcoming" }),
      makeGame({ id: "mf-u3", date: "2026-10-24", awaySlug: "t5", homeSlug: "t6", status: "upcoming" })
    )
    const snap = computePlayoffOdds({
      seasonId: "test-maxflow-7t",
      seasonName: "MaxFlow 7T",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 5,
      games,
      mode: "50_50",
      iterations: 2_000,
      includeTimeline: false,
    })
    const bySlug = Object.fromEntries(snap.teams.map((t) => [t.slug, t]))
    expect(bySlug.t0.clinched).toBe(true)
    expect(bySlug.t1.clinched).toBe(true)
    expect(bySlug.t2.clinched).toBe(true)
    expect(bySlug.t4.clinched).toBe(true)
    expect(bySlug.t3.eliminated).toBe(true)
    expect(bySlug.t5.clinched).toBe(false)
    expect(bySlug.t6.clinched).toBe(false)
  })

  it("handles historical non-forfeit ties cleanly (1 pt each, 0 ROW, resultLabel 'T') and strips SOWG from PythagenPuck", () => {
    const games: PlayoffSimGame[] = [
      // Historical tie 3-3
      makeGame({
        id: "tie-1",
        date: "2026-10-10",
        awaySlug: "a",
        homeSlug: "b",
        awayScore: 3,
        homeScore: 3,
        status: "final",
      }),
      // Shootout win 4-3 (SOWG stripped -> 3 GF / 3 GA each for PythagenPuck!)
      makeGame({
        id: "so-1",
        date: "2026-10-10",
        awaySlug: "c",
        homeSlug: "d",
        awayScore: 4,
        homeScore: 3,
        hasShootout: true,
        status: "final",
      }),
      makeGame({ id: "u-1", date: "2026-10-17", awaySlug: "a", homeSlug: "c", status: "upcoming" }),
      makeGame({ id: "u-2", date: "2026-10-17", awaySlug: "b", homeSlug: "d", status: "upcoming" }),
    ]
    const snap = computePlayoffOdds({
      seasonId: "test-ties-sowg",
      seasonName: "Ties & SOWG",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "weighted",
      iterations: 2_000,
      includeTimeline: false,
    })
    const bySlug = Object.fromEntries(snap.teams.map((t) => [t.slug, t]))
    // Non-forfeit tie: 1 pt each, 1 tie, 0 ROW, resultLabel "T"
    expect(bySlug.a.pts).toBe(1)
    expect(bySlug.b.pts).toBe(1)
    expect(bySlug.a.ties).toBe(1)
    expect(bySlug.b.ties).toBe(1)
    expect(bySlug.a.row).toBe(0)
    expect(bySlug.b.row).toBe(0)
    expect(bySlug.a.lastGame?.resultLabel).toBe("T")
    expect(bySlug.b.lastGame?.resultLabel).toBe("T")

    // Shootout winning goal stripped: c & d both have 3 non-SOWG GF and 3 GA -> identical 0.500 strength!
    expect(bySlug.c.strength).toBeCloseTo(0.5, 4)
    expect(bySlug.d.strength).toBeCloseTo(0.5, 4)
    expect(bySlug.c.row).toBe(0) // Shootout win does NOT count as ROW
    expect(bySlug.c.pts).toBe(2)
    expect(bySlug.d.pts).toBe(1)
  })

  it("falls through disconnected 4-team H2H graphs to GD and shares RPI ranks on ties", () => {
    // 4 teams all tied on 6 pts, 2 ROW; only (0 vs 1) and (2 vs 3) have played (disconnected graph!).
    // Team 3 has best GD (+10) -> must win seed #1 instead of being distorted by intra-pair H2H.
    const pts = Int16Array.from([6, 6, 6, 6])
    const row = Int16Array.from([2, 2, 2, 2])
    const gd = Int16Array.from([2, 1, 5, 10])
    const gf = Int16Array.from([10, 9, 12, 18])
    const h2hPts = new Int16Array(16)
    const h2hPoss = new Int16Array(16)
    // 0 beat 1 (3-0), 2 beat 3 (3-0), no cross-games between {0,1} and {2,3}
    h2hPts[0 * 4 + 1] = 3
    h2hPoss[0 * 4 + 1] = 3
    h2hPoss[1 * 4 + 0] = 3
    h2hPts[2 * 4 + 3] = 3
    h2hPoss[2 * 4 + 3] = 3
    h2hPoss[3 * 4 + 2] = 3

    const order = rankTeamsRule213(
      4,
      pts,
      row,
      gd,
      gf,
      h2hPts,
      h2hPoss,
      Float64Array.from([0.5, 0.5, 0.5, 0.5])
    )
    expect(Array.from(order)).toEqual([3, 2, 0, 1])

    // Competition ranking for tied RPIs (all 4 teams at 0 GP have identical 0.500 RPI -> all rank 1)
    const zeroGames = buildSyntheticSeason(["a", "b", "c", "d"], 1, 0)
    const snap = computePlayoffOdds({
      seasonId: "test-rpi-ties",
      seasonName: "RPI Ties",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games: zeroGames,
      mode: "50_50",
      iterations: 1_000,
      includeTimeline: false,
    })
    expect(snap.teams.every((t) => t.rpiRank === 1)).toBe(true)
  })
})

describe("Attendance Impact & Full-Strength Rating", () => {
  it("computes avgAttendance, attendanceTier, fullStrength, and attendanceDelta for short-benched and full-benched teams in Fall while preserving GF + GA", () => {
    const games: PlayoffSimGame[] = [
      // Game 1: team 'a' plays short-benched (8 vs 13) and loses 2-3
      makeGame({
        id: "att-1",
        date: "2026-10-03",
        awaySlug: "a",
        homeSlug: "b",
        awayScore: 2,
        homeScore: 3,
        awayAttendance: 8,
        homeAttendance: 13,
        status: "final",
      }),
      // Game 2: team 'a' plays short-benched (8 vs 13) and ties 3-3
      makeGame({
        id: "att-2",
        date: "2026-10-10",
        awaySlug: "a",
        homeSlug: "b",
        awayScore: 3,
        homeScore: 3,
        awayAttendance: 8,
        homeAttendance: 13,
        status: "final",
      }),
      makeGame({
        id: "att-u1",
        date: "2026-10-17",
        awaySlug: "a",
        homeSlug: "b",
        status: "upcoming",
      }),
    ]

    const snap = computePlayoffOdds({
      seasonId: "test-att-fall",
      seasonName: "Fall Attendance",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 1,
      games,
      mode: "weighted",
      iterations: 2_000,
      includeTimeline: false,
    })

    expect(snap.calibration.attendance).toEqual({
      lowP20: 9,
      medianP50: 11,
      highP80: 13,
      presetHeadcounts: { low: 8.3, avg: 11.0, high: 13.8 },
      logOddsSlope: 1.703,
      goalDiffSlope: 3.882,
    })

    const bySlug = Object.fromEntries(snap.teams.map((t) => [t.slug, t]))
    expect(bySlug.a.avgAttendance).toBe(8)
    expect(bySlug.a.attendanceTier).toBe("low")
    expect(bySlug.a.fullStrength).toBeGreaterThan(bySlug.a.strength)
    expect(bySlug.a.attendanceDelta).toBeGreaterThan(0)

    expect(bySlug.b.avgAttendance).toBe(13)
    expect(bySlug.b.attendanceTier).toBe("high")
    expect(bySlug.b.fullStrength).toBeLessThan(bySlug.b.strength)
    expect(bySlug.b.attendanceDelta).toBeLessThan(0)

    // Verify exact goal-rate de-attending math & GF + GA conservation
    const attGdA = BASH_CALIBRATION.fall.attendance.goalDiffSlope * Math.log(8 / 13)
    const adjGfA = Math.max(0, 2 - 0.5 * attGdA) + Math.max(0, 3 - 0.5 * attGdA)
    const adjGaA = Math.max(0, 3 + 0.5 * attGdA) + Math.max(0, 3 + 0.5 * attGdA)
    expect(adjGfA + adjGaA).toBeCloseTo(2 + 3 + 3 + 3, 10)
    const expectedFullA = computeWeightedStrength(adjGfA, adjGaA, 2, BASH_CALIBRATION.fall).strength
    expect(bySlug.a.fullStrength).toBeCloseTo(Math.round(expectedFullA * 1000) / 1000, 3)
  })

  it("handles missing, zero, and one-sided boxscores without NaN and clamps 0-goal shutouts cleanly", () => {
    const games: PlayoffSimGame[] = [
      // One-sided boxscore: away has 9, home has null -> avgAttendance=9 for 'a', null for 'b', no de-attending
      makeGame({
        id: "one-1",
        date: "2026-10-03",
        awaySlug: "a",
        homeSlug: "b",
        awayScore: 1,
        homeScore: 4,
        awayAttendance: 9,
        homeAttendance: null,
        status: "final",
      }),
      // Missing boxscores on both sides (c vs d)
      makeGame({
        id: "miss-1",
        date: "2026-10-03",
        awaySlug: "c",
        homeSlug: "d",
        awayScore: 0,
        homeScore: 5,
        status: "final",
      }),
      // Shutout with extreme attendance imbalance (tests 0-goal floor clamp)
      makeGame({
        id: "clamp-1",
        date: "2026-10-10",
        awaySlug: "c",
        homeSlug: "d",
        awayScore: 0,
        homeScore: 6,
        awayAttendance: 15,
        homeAttendance: 6,
        status: "final",
      }),
      makeGame({ id: "u-ab", date: "2026-10-17", awaySlug: "a", homeSlug: "b", status: "upcoming" }),
      makeGame({ id: "u-cd", date: "2026-10-17", awaySlug: "c", homeSlug: "d", status: "upcoming" }),
    ]

    const snap = computePlayoffOdds({
      seasonId: "test-att-missing",
      seasonName: "Missing Boxscores",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "weighted",
      iterations: 1_000,
      includeTimeline: false,
    })

    const bySlug = Object.fromEntries(snap.teams.map((t) => [t.slug, t]))
    expect(bySlug.a.avgAttendance).toBe(9)
    expect(bySlug.a.attendanceTier).toBe("low")
    expect(bySlug.a.fullStrength).toBe(bySlug.a.strength)
    expect(bySlug.a.attendanceDelta).toBe(0)

    expect(bySlug.b.avgAttendance).toBeNull()
    expect(bySlug.b.attendanceTier).toBeNull()
    expect(bySlug.b.fullStrength).toBe(bySlug.b.strength)
    expect(bySlug.b.attendanceDelta).toBe(0)

    for (const row of snap.teams) {
      expect(Number.isFinite(row.fullStrength)).toBe(true)
      expect(Number.isFinite(row.attendanceDelta)).toBe(true)
      expect(row.fullStrength).toBeGreaterThanOrEqual(0.05)
      expect(row.fullStrength).toBeLessThanOrEqual(0.95)
    }
  })

  it("keeps baseline stateHash and playoffPct bit-identical with vs without boxscore attendance", () => {
    const baseGames = buildSyntheticSeason(["a", "b", "c", "d"], 2, 2)
    const withAttendance = baseGames.map((g, idx) =>
      g.status === "final"
        ? {
            ...g,
            awayAttendance: idx % 2 === 0 ? 7 : 14,
            homeAttendance: idx % 2 === 0 ? 14 : 8,
          }
        : g
    )

    const snapWithout = computePlayoffOdds({
      seasonId: "test-att-invariance",
      seasonName: "Invariance",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games: baseGames,
      mode: "weighted",
      iterations: 2_000,
      includeTimeline: false,
    })
    const snapWith = computePlayoffOdds({
      seasonId: "test-att-invariance",
      seasonName: "Invariance",
      seasonStatus: "active",
      seasonType: "fall",
      configuredPlayoffTeams: 2,
      games: withAttendance,
      mode: "weighted",
      iterations: 2_000,
      includeTimeline: false,
    })

    expect(snapWith.stateHash).toBe(snapWithout.stateHash)
    const byWithout = Object.fromEntries(snapWithout.teams.map((t) => [t.slug, t]))
    const byWith = Object.fromEntries(snapWith.teams.map((t) => [t.slug, t]))
    for (const slug of ["a", "b", "c", "d"]) {
      expect(byWith[slug].playoffPct).toBe(byWithout[slug].playoffPct)
      expect(byWith[slug].avgSeed).toBe(byWithout[slug].avgSeed)
      expect(byWith[slug].strength).toBe(byWithout[slug].strength)
    }
  })

  it("applies Summer thresholds (7 / 9 / 11) and Summer slopes", () => {
    const games: PlayoffSimGame[] = [
      makeGame({
        id: "sum-1",
        date: "2026-07-05",
        awaySlug: "a",
        homeSlug: "b",
        awayScore: 4,
        homeScore: 5,
        awayAttendance: 7,
        homeAttendance: 11,
        status: "final",
      }),
      makeGame({
        id: "sum-2",
        date: "2026-07-12",
        awaySlug: "c",
        homeSlug: "d",
        awayScore: 5,
        homeScore: 5,
        awayAttendance: 9,
        homeAttendance: 9,
        status: "final",
      }),
      makeGame({ id: "sum-u1", date: "2026-07-19", awaySlug: "a", homeSlug: "b", status: "upcoming" }),
    ]

    const snap = computePlayoffOdds({
      seasonId: "test-att-summer",
      seasonName: "Summer Att",
      seasonType: "summer",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "weighted",
      iterations: 1_000,
      includeTimeline: false,
    })

    expect(snap.calibration.attendance).toEqual({
      lowP20: 7,
      medianP50: 9,
      highP80: 11,
      presetHeadcounts: { low: 6.0, avg: 9.0, high: 11.8 },
      logOddsSlope: 1.276,
      goalDiffSlope: 2.747,
    })

    const bySlug = Object.fromEntries(snap.teams.map((t) => [t.slug, t]))
    expect(bySlug.a.avgAttendance).toBe(7)
    expect(bySlug.a.attendanceTier).toBe("low")
    expect(bySlug.b.avgAttendance).toBe(11)
    expect(bySlug.b.attendanceTier).toBe("high")
    expect(bySlug.c.avgAttendance).toBe(9)
    expect(bySlug.c.attendanceTier).toBe("avg")
  })

  it("shifts playoffPct in full_strength mode while preserving Observed strength and building a full timeline", () => {
    // Team 'a' played short-benched (7 vs 14) and lost close games; team 'b' had full benches
    const games: PlayoffSimGame[] = [
      makeGame({
        id: "fs-1",
        date: "2026-10-03",
        awaySlug: "a",
        homeSlug: "b",
        awayScore: 2,
        homeScore: 4,
        awayAttendance: 7,
        homeAttendance: 14,
        status: "final",
      }),
      makeGame({
        id: "fs-2",
        date: "2026-10-10",
        awaySlug: "a",
        homeSlug: "b",
        awayScore: 3,
        homeScore: 4,
        awayAttendance: 7,
        homeAttendance: 14,
        status: "final",
      }),
      makeGame({
        id: "fs-3",
        date: "2026-10-17",
        awaySlug: "c",
        homeSlug: "d",
        awayScore: 3,
        homeScore: 3,
        awayAttendance: 11,
        homeAttendance: 11,
        status: "final",
      }),
      // Remaining schedule where 'a' plays 'c' and 'd' multiple times so strength shift moves playoffPct
      makeGame({ id: "fs-u1", date: "2026-10-24", awaySlug: "a", homeSlug: "c", status: "upcoming" }),
      makeGame({ id: "fs-u2", date: "2026-10-24", awaySlug: "b", homeSlug: "d", status: "upcoming" }),
      makeGame({ id: "fs-u3", date: "2026-10-31", awaySlug: "a", homeSlug: "d", status: "upcoming" }),
      makeGame({ id: "fs-u4", date: "2026-10-31", awaySlug: "b", homeSlug: "c", status: "upcoming" }),
      makeGame({ id: "fs-u5", date: "2026-11-07", awaySlug: "a", homeSlug: "b", status: "upcoming" }),
      makeGame({ id: "fs-u6", date: "2026-11-07", awaySlug: "c", homeSlug: "d", status: "upcoming" }),
    ]

    const baseline = computePlayoffOdds({
      seasonId: "test-fullstr-wi",
      seasonName: "FullStr WI",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "weighted",
      iterations: 5_000,
      includeTimeline: false,
    })
    const fullStrSnap = computePlayoffOdds({
      seasonId: "test-fullstr-wi",
      seasonName: "FullStr WI",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "full_strength",
      iterations: 5_000,
      includeTimeline: true,
    })

    expect(fullStrSnap.stateHash).not.toBe(baseline.stateHash)
    const baseBySlug = Object.fromEntries(baseline.teams.map((t) => [t.slug, t]))
    const fullBySlug = Object.fromEntries(fullStrSnap.teams.map((t) => [t.slug, t]))

    // Observed strength MUST remain unchanged in full_strength mode
    expect(fullBySlug.a.strength).toBe(baseBySlug.a.strength)
    expect(fullBySlug.b.strength).toBe(baseBySlug.b.strength)
    expect(fullBySlug.a.fullStrength).toBe(baseBySlug.a.fullStrength)
    // Short-benched team 'a' improves in simulated playoff odds; full-benched 'b' drops
    expect(fullBySlug.a.playoffPct).toBeGreaterThan(baseBySlug.a.playoffPct)
    expect(fullBySlug.b.playoffPct).toBeLessThan(baseBySlug.b.playoffPct)
    expect(fullStrSnap.timeline.length).toBeGreaterThan(0)
  })

  it("applies gameAttendanceOverrides additively with full_strength mode, canonicalizes/ignores net-neutral overrides, and ignores overrides in 50_50 and classic modes", () => {
    const games: PlayoffSimGame[] = [
      makeGame({
        id: "ov-f1",
        date: "2026-10-03",
        awaySlug: "a",
        homeSlug: "b",
        awayScore: 2,
        homeScore: 4,
        awayAttendance: 7,
        homeAttendance: 14,
        status: "final",
      }),
      makeGame({
        id: "ov-f2",
        date: "2026-10-03",
        awaySlug: "c",
        homeSlug: "d",
        awayScore: 3,
        homeScore: 3,
        awayAttendance: 11,
        homeAttendance: 11,
        status: "final",
      }),
      makeGame({ id: "ov-u1", date: "2026-10-10", awaySlug: "a", homeSlug: "b", status: "upcoming" }),
      makeGame({ id: "ov-u2", date: "2026-10-10", awaySlug: "c", homeSlug: "d", status: "upcoming" }),
      makeGame({ id: "ov-u3", date: "2026-10-17", awaySlug: "a", homeSlug: "c", status: "upcoming" }),
      makeGame({ id: "ov-u4", date: "2026-10-17", awaySlug: "b", homeSlug: "d", status: "upcoming" }),
    ]

    const baseWeighted = computePlayoffOdds({
      seasonId: "test-att-ov",
      seasonName: "Att Override",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "weighted",
      iterations: 5_000,
      includeTimeline: false,
    })

    const ovWeighted = computePlayoffOdds({
      seasonId: "test-att-ov",
      seasonName: "Att Override",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "weighted",
      iterations: 5_000,
      includeTimeline: false,
      gameAttendanceOverrides: { "ov-u1": { away: "low", home: "high" } },
    })

    const combinedFullStr = computePlayoffOdds({
      seasonId: "test-att-ov",
      seasonName: "Att Override",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "full_strength",
      iterations: 5_000,
      includeTimeline: false,
      gameAttendanceOverrides: { "ov-u1": { away: "low", home: "high" } },
    })

    const baseWBy = Object.fromEntries(baseWeighted.teams.map((t) => [t.slug, t]))
    const ovWBy = Object.fromEntries(ovWeighted.teams.map((t) => [t.slug, t]))
    const combBy = Object.fromEntries(combinedFullStr.teams.map((t) => [t.slug, t]))

    expect(ovWeighted.stateHash).not.toBe(baseWeighted.stateHash)
    expect(combinedFullStr.stateHash).not.toBe(ovWeighted.stateHash)
    // Home team 'b' boosted by { away: 'low', home: 'high' }
    expect(ovWBy.b.playoffPct).toBeGreaterThan(baseWBy.b.playoffPct)
    // Additive composition with full_strength mode changes odds relative to ovWeighted alone
    expect(combBy.a.playoffPct).toBeGreaterThan(ovWBy.a.playoffPct)

    // Canonical equivalence: { away: "low" } === { away: "low", home: "avg" }
    const singleSide = computePlayoffOdds({
      seasonId: "test-att-ov",
      seasonName: "Att Override",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "weighted",
      iterations: 2_000,
      includeTimeline: false,
      gameAttendanceOverrides: { "ov-u1": { away: "low" } },
    })
    const explicitAvg = computePlayoffOdds({
      seasonId: "test-att-ov",
      seasonName: "Att Override",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "weighted",
      iterations: 2_000,
      includeTimeline: false,
      gameAttendanceOverrides: { "ov-u1": { away: "low", home: "avg" } },
    })
    expect(singleSide.stateHash).toBe(explicitAvg.stateHash)
    expect(singleSide.teams.map((t) => t.playoffPct)).toEqual(explicitAvg.teams.map((t) => t.playoffPct))

    // Net-neutral overrides ({ away: "avg" }, { away: "low", home: "low" }, { away: "high", home: "high" }) match baseline
    const neutralOv = computePlayoffOdds({
      seasonId: "test-att-ov",
      seasonName: "Att Override",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "weighted",
      iterations: 5_000,
      includeTimeline: false,
      gameAttendanceOverrides: {
        "ov-u1": { away: "avg" },
        "ov-u2": { away: "low", home: "low" },
        "ov-u3": { away: "high", home: "high" },
      },
    })
    expect(neutralOv.stateHash).toBe(baseWeighted.stateHash)
    expect(neutralOv.teams.map((t) => t.playoffPct)).toEqual(baseWeighted.teams.map((t) => t.playoffPct))

    // Ignored in 50_50 and classic modes
    for (const nonWeightedMode of ["50_50", "classic"] as const) {
      const mBase = computePlayoffOdds({
        seasonId: "test-att-ov",
        seasonName: "Att Override",
        seasonType: "fall",
        seasonStatus: "active",
        configuredPlayoffTeams: 2,
        games,
        mode: nonWeightedMode,
        iterations: 2_000,
        includeTimeline: false,
      })
      const mWithAtt = computePlayoffOdds({
        seasonId: "test-att-ov",
        seasonName: "Att Override",
        seasonType: "fall",
        seasonStatus: "active",
        configuredPlayoffTeams: 2,
        games,
        mode: nonWeightedMode,
        iterations: 2_000,
        includeTimeline: false,
        gameAttendanceOverrides: { "ov-u1": { away: "low", home: "high" } },
      })
      expect(mWithAtt.stateHash).toBe(mBase.stateHash)
      expect(mWithAtt.teams.map((t) => t.playoffPct)).toEqual(mBase.teams.map((t) => t.playoffPct))
      for (const row of mWithAtt.teams) {
        expect(row.fullStrength).toBe(row.strength)
        expect(row.attendanceDelta).toBe(0)
        if (row.slug === "a") {
          expect(row.avgAttendance).toBe(7)
          expect(row.attendanceTier).toBe("low")
        }
      }
    }
  })

  it("preserves GF + GA in non-clamped de-attending, clamps at 0 without NaN, and handles zero/negative/NaN/one-sided attendance", () => {
    const slope = BASH_CALIBRATION.fall.attendance.goalDiffSlope

    // Non-clamped de-attending preserves exact GF + GA sum
    const nonClamped = deAttendGameGoals(4, 3, 8, 13, slope)
    expect(nonClamped.adjGf).toBeGreaterThan(4)
    expect(nonClamped.adjGa).toBeLessThan(3)
    expect(nonClamped.adjGf + nonClamped.adjGa).toBeCloseTo(7, 12)

    // 0-goal shutout with huge attendance advantage clamps at 0 and stays finite/non-negative
    const clamped = deAttendGameGoals(0, 6, 15, 6, slope)
    expect(clamped.adjGf).toBe(0)
    expect(clamped.adjGa).toBeGreaterThan(6)
    expect(Number.isFinite(clamped.adjGf)).toBe(true)
    expect(Number.isFinite(clamped.adjGa)).toBe(true)

    // Zero, negative, NaN, Infinity, null, and undefined leave goals unadjusted
    const badInputs: Array<[number | null | undefined, number | null | undefined]> = [
      [0, 11],
      [11, 0],
      [-3, 11],
      [11, -1],
      [Number.NaN, 11],
      [11, Number.NaN],
      [Number.POSITIVE_INFINITY, 11],
      [null, 11],
      [11, undefined],
    ]
    for (const [teamAtt, oppAtt] of badInputs) {
      expect(deAttendGameGoals(3, 2, teamAtt, oppAtt, slope)).toEqual({ adjGf: 3, adjGa: 2 })
    }

    // Full simulation integration with 0, negative, NaN, and missing opponent attendance
    const edgeGames: PlayoffSimGame[] = [
      makeGame({
        id: "edge-1",
        date: "2026-10-03",
        awaySlug: "a",
        homeSlug: "b",
        awayScore: 3,
        homeScore: 2,
        awayAttendance: 0,
        homeAttendance: 12,
        status: "final",
      }),
      makeGame({
        id: "edge-2",
        date: "2026-10-10",
        awaySlug: "a",
        homeSlug: "b",
        awayScore: 2,
        homeScore: 4,
        awayAttendance: Number.NaN,
        homeAttendance: -5,
        status: "final",
      }),
      makeGame({ id: "edge-u1", date: "2026-10-17", awaySlug: "a", homeSlug: "b", status: "upcoming" }),
    ]
    const snap = computePlayoffOdds({
      seasonId: "test-att-invalid",
      seasonName: "Invalid Att",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 1,
      games: edgeGames,
      mode: "weighted",
      iterations: 1_000,
      includeTimeline: false,
    })
    const bySlug = Object.fromEntries(snap.teams.map((t) => [t.slug, t]))
    expect(bySlug.a.avgAttendance).toBeNull()
    expect(bySlug.a.attendanceTier).toBeNull()
    expect(bySlug.a.fullStrength).toBe(bySlug.a.strength)
    expect(bySlug.a.attendanceDelta).toBe(0)
    expect(bySlug.b.avgAttendance).toBe(12)
    expect(bySlug.b.fullStrength).toBe(bySlug.b.strength)
    expect(bySlug.b.attendanceDelta).toBe(0)
  })

  it("verifies Summer goalDiffSlope (2.747) on fullStrength and logOddsSlope (1.276) + presets (6.0/9.0/11.8) on overrides", () => {
    const summerGames: PlayoffSimGame[] = [
      makeGame({
        id: "s-f1",
        date: "2026-07-05",
        awaySlug: "a",
        homeSlug: "b",
        awayScore: 4,
        homeScore: 5,
        awayAttendance: 7,
        homeAttendance: 11,
        status: "final",
      }),
      makeGame({
        id: "s-f2",
        date: "2026-07-05",
        awaySlug: "c",
        homeSlug: "d",
        awayScore: 5,
        homeScore: 5,
        awayAttendance: 9,
        homeAttendance: 9,
        status: "final",
      }),
      makeGame({ id: "s-u1", date: "2026-07-12", awaySlug: "a", homeSlug: "b", status: "upcoming" }),
      makeGame({ id: "s-u2", date: "2026-07-12", awaySlug: "c", homeSlug: "d", status: "upcoming" }),
      makeGame({ id: "s-u3", date: "2026-07-19", awaySlug: "a", homeSlug: "c", status: "upcoming" }),
      makeGame({ id: "s-u4", date: "2026-07-19", awaySlug: "b", homeSlug: "d", status: "upcoming" }),
    ]

    const baseSummer = computePlayoffOdds({
      seasonId: "test-summer-cal",
      seasonName: "Summer Cal",
      seasonType: "summer",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games: summerGames,
      mode: "weighted",
      iterations: 5_000,
      includeTimeline: false,
    })

    // Exact Summer goalDiffSlope = 2.747 check (and distinct from Fall's 3.882)
    const { adjGf, adjGa } = deAttendGameGoals(4, 5, 7, 11, 2.747)
    const expectedFullA = Math.round(computeWeightedStrength(adjGf, adjGa, 1, BASH_CALIBRATION.summer).strength * 1000) / 1000
    const fallSlopeAlt = deAttendGameGoals(4, 5, 7, 11, BASH_CALIBRATION.fall.attendance.goalDiffSlope)
    const unexpectedFallA = Math.round(computeWeightedStrength(fallSlopeAlt.adjGf, fallSlopeAlt.adjGa, 1, BASH_CALIBRATION.summer).strength * 1000) / 1000
    const baseBySlug = Object.fromEntries(baseSummer.teams.map((t) => [t.slug, t]))
    expect(baseBySlug.a.fullStrength).toBe(expectedFullA)
    expect(baseBySlug.a.fullStrength).not.toBe(unexpectedFallA)

    // Summer logOddsSlope = 1.276 and presetHeadcounts { low: 6.0, avg: 9.0, high: 11.8 } on gameAttendanceOverrides
    const ovSummer = computePlayoffOdds({
      seasonId: "test-summer-cal",
      seasonName: "Summer Cal",
      seasonType: "summer",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games: summerGames,
      mode: "weighted",
      iterations: 5_000,
      includeTimeline: false,
      gameAttendanceOverrides: { "s-u1": { away: "low", home: "high" } },
    })

    const baseU1 = baseSummer.bigGames.find((g) => g.gameId === "s-u1")!
    const ovU1 = ovSummer.bigGames.find((g) => g.gameId === "s-u1")!
    expect(ovU1.homeWinProb).toBeGreaterThan(baseU1.homeWinProb)
    expect(ovU1.awayWinProb).toBeLessThan(baseU1.awayWinProb)

    // Verify win probability multiplier uses Summer slope (1.276) and presets (6.0 vs 11.8)
    const pBase = log5(baseBySlug.b.strength, baseBySlug.a.strength)
    const summerM = Math.exp(1.276 * Math.log(11.8 / 6.0))
    const pSummerAdj = (pBase * summerM) / (pBase * summerM + (1 - pBase))
    expect(pSummerAdj).toBeGreaterThan(pBase)
    expect(ovU1.homeWinProb / 100).toBeCloseTo(pSummerAdj, 1)
  })

  it("ignores isForfeit games with attendance populated and strips SOWG before de-attending hasShootout games", () => {
    const games: PlayoffSimGame[] = [
      makeGame({
        id: "ff-real",
        date: "2026-10-03",
        awaySlug: "a",
        homeSlug: "b",
        awayScore: 3,
        homeScore: 3,
        awayAttendance: 11,
        homeAttendance: 11,
        status: "final",
      }),
      // Forfeit with extreme attendance must be ignored by avgAttendance and fullStrength
      makeGame({
        id: "ff-forfeit",
        date: "2026-10-10",
        awaySlug: "a",
        homeSlug: "b",
        awayScore: 0,
        homeScore: 5,
        awayAttendance: 5,
        homeAttendance: 16,
        isForfeit: true,
        status: "final",
      }),
      // Shootout loss for 'c' (2-3 SO) with 8 vs 13 attendance: SOWG must be stripped (to 2-2) BEFORE de-attending
      makeGame({
        id: "so-1",
        date: "2026-10-10",
        awaySlug: "c",
        homeSlug: "d",
        awayScore: 2,
        homeScore: 3,
        awayAttendance: 8,
        homeAttendance: 13,
        isOvertime: true,
        hasShootout: true,
        status: "final",
      }),
      makeGame({ id: "u-1", date: "2026-10-17", awaySlug: "a", homeSlug: "c", status: "upcoming" }),
    ]

    const snap = computePlayoffOdds({
      seasonId: "test-ff-so",
      seasonName: "Forfeit & SO",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "weighted",
      iterations: 1_000,
      includeTimeline: false,
    })

    const bySlug = Object.fromEntries(snap.teams.map((t) => [t.slug, t]))
    expect(bySlug.a.avgAttendance).toBe(11)
    expect(bySlug.b.avgAttendance).toBe(11)
    expect(bySlug.a.fullStrength).toBe(bySlug.a.strength)
    expect(bySlug.b.fullStrength).toBe(bySlug.b.strength)

    const { adjGf: soAdjGf, adjGa: soAdjGa } = deAttendGameGoals(
      2,
      2,
      8,
      13,
      BASH_CALIBRATION.fall.attendance.goalDiffSlope
    )
    const expectedC = Math.round(computeWeightedStrength(soAdjGf, soAdjGa, 1, BASH_CALIBRATION.fall).strength * 1000) / 1000
    const unstripped = deAttendGameGoals(2, 3, 8, 13, BASH_CALIBRATION.fall.attendance.goalDiffSlope)
    const wrongUnstrippedC = Math.round(computeWeightedStrength(unstripped.adjGf, unstripped.adjGa, 1, BASH_CALIBRATION.fall).strength * 1000) / 1000
    expect(bySlug.c.fullStrength).toBe(expectedC)
    expect(bySlug.c.fullStrength).not.toBe(wrongUnstrippedC)
  })

  it("supports single-sided overrides, ignores overrides on final/locked games, shifts BigGame win probs, and aligns timeline in full_strength mode", () => {
    const games: PlayoffSimGame[] = [
      makeGame({
        id: "bg-f1",
        date: "2026-10-03",
        awaySlug: "a",
        homeSlug: "b",
        awayScore: 2,
        homeScore: 4,
        awayAttendance: 7,
        homeAttendance: 14,
        status: "final",
      }),
      makeGame({
        id: "bg-f2",
        date: "2026-10-10",
        awaySlug: "c",
        homeSlug: "d",
        awayScore: 3,
        homeScore: 3,
        awayAttendance: 11,
        homeAttendance: 11,
        status: "final",
      }),
      makeGame({ id: "bg-u1", date: "2026-10-17", awaySlug: "a", homeSlug: "b", status: "upcoming" }),
      makeGame({ id: "bg-u2", date: "2026-10-17", awaySlug: "c", homeSlug: "d", status: "upcoming" }),
      makeGame({ id: "bg-u3", date: "2026-10-24", awaySlug: "a", homeSlug: "c", status: "upcoming" }),
      makeGame({ id: "bg-u4", date: "2026-10-24", awaySlug: "b", homeSlug: "d", status: "upcoming" }),
    ]

    const base = computePlayoffOdds({
      seasonId: "test-bg-shift",
      seasonName: "BG Shift",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "weighted",
      iterations: 3_000,
      includeTimeline: true,
    })

    // Single-sided override { away: "low" } defaults home to "avg" (11.0) and boosts homeWinProb
    const singleSide = computePlayoffOdds({
      seasonId: "test-bg-shift",
      seasonName: "BG Shift",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "weighted",
      iterations: 3_000,
      includeTimeline: false,
      gameAttendanceOverrides: { "bg-u1": { away: "low" } },
    })
    const baseU1 = base.bigGames.find((g) => g.gameId === "bg-u1")!
    const singleU1 = singleSide.bigGames.find((g) => g.gameId === "bg-u1")!
    expect(singleSide.stateHash).not.toBe(base.stateHash)
    expect(singleU1.homeWinProb).toBeGreaterThan(baseU1.homeWinProb)
    expect(singleU1.awayWinProb).toBeLessThan(baseU1.awayWinProb)
    expect(singleU1.awayWinProb + singleU1.homeWinProb).toBeCloseTo(100, 1)

    // full_strength mode also shifts BigGame awayWinProb/homeWinProb and aligns timeline matchdays
    const fullStrWithTimeline = computePlayoffOdds({
      seasonId: "test-bg-shift",
      seasonName: "BG Shift",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "full_strength",
      iterations: 3_000,
      includeTimeline: true,
    })
    const fullStrU1 = fullStrWithTimeline.bigGames.find((g) => g.gameId === "bg-u1")!
    expect(fullStrU1.awayWinProb).toBeGreaterThan(baseU1.awayWinProb)
    expect(fullStrU1.homeWinProb).toBeLessThan(baseU1.homeWinProb)
    // Timeline final point matches snapshot and intermediate matchdays also reflect useFullStrength
    const lastTl = fullStrWithTimeline.timeline[fullStrWithTimeline.timeline.length - 1]
    const prevTlFull = fullStrWithTimeline.timeline[fullStrWithTimeline.timeline.length - 2]
    const prevTlBase = base.timeline[base.timeline.length - 2]
    const fullTeamA = fullStrWithTimeline.teams.find((t) => t.slug === "a")!
    expect(lastTl.teams.a.playoffPct).toBe(fullTeamA.playoffPct)
    expect(prevTlFull.teams.a.playoffPct).toBeGreaterThan(prevTlBase.teams.a.playoffPct)

    // Overrides targeting a final game or a lockedOutcomes game leave stateHash and playoffPct identical
    const lockedBase = computePlayoffOdds({
      seasonId: "test-bg-shift",
      seasonName: "BG Shift",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "weighted",
      iterations: 3_000,
      includeTimeline: false,
      lockedOutcomes: { "bg-u2": "away_reg" },
    })
    const overrideOnFinalAndLocked = computePlayoffOdds({
      seasonId: "test-bg-shift",
      seasonName: "BG Shift",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "weighted",
      iterations: 3_000,
      includeTimeline: false,
      lockedOutcomes: { "bg-u2": "away_reg" },
      gameAttendanceOverrides: {
        "bg-f1": { away: "low", home: "high" },
        "bg-u2": { away: "low", home: "high" },
      },
    })
    expect(overrideOnFinalAndLocked.stateHash).toBe(lockedBase.stateHash)
    expect(overrideOnFinalAndLocked.teams.map((t) => t.playoffPct)).toEqual(
      lockedBase.teams.map((t) => t.playoffPct)
    )
  })
})

describe("Playoff Odds Audit Fixes — SCS Classic Fixed Strengths, otLoserGoals & extraNorm", () => {
  it("keeps SCS Classic on fixed regressed strengths (no Beta posterior overdispersion)", () => {
    // Two teams with 2 GP each (1-1 split, s = 0.500) and 6 remaining games between them.
    // Under fixed strength (no Beta sampling), P(team A wins all 6 in reg) = (0.5 * (1 - pExtra))^6 ≈ 0.0074.
    // Under Beta(k*s, k*(1-s)) sampling with k=1.5 (kappa=15), positive correlation across games inflates
    // the 6-0 tail probability by >3x (~0.025+). Checking 6-win finish count cleanly proves no Beta sampling.
    const games: PlayoffSimGame[] = [
      makeGame({ id: "c-f1", date: "2026-10-03", awaySlug: "a", homeSlug: "b", awayScore: 4, homeScore: 2, status: "final" }),
      makeGame({ id: "c-f2", date: "2026-10-10", awaySlug: "b", homeSlug: "a", awayScore: 4, homeScore: 2, status: "final" }),
      ...Array.from({ length: 6 }, (_, i) =>
        makeGame({
          id: `c-u${i + 1}`,
          date: `2026-10-${String(17 + i).padStart(2, "0")}`,
          awaySlug: "a",
          homeSlug: "b",
          awayScore: null,
          homeScore: null,
          status: "upcoming",
        })
      ),
    ]

    const classicSnap = computePlayoffOdds({
      seasonId: "test-classic-fixed",
      seasonName: "Classic Fixed",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 1,
      games,
      mode: "classic",
      iterations: 20_000,
      includeTimeline: false,
      includeTailProbes: false,
    })
    const weightedSnap = computePlayoffOdds({
      seasonId: "test-classic-fixed",
      seasonName: "Classic Fixed",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 1,
      games,
      mode: "weighted",
      iterations: 20_000,
      includeTimeline: false,
      includeTailProbes: false,
    })

    const classicWinOut = classicSnap.teams[0].whatIfRows.find((r) => r.minAddedPts === 18)
    const weightedWinOut = weightedSnap.teams[0].whatIfRows.find((r) => r.minAddedPts === 18)
    // Under fixed 50% strength with 12% extra time: (0.44)^6 = 0.00725 -> ~145 sims out of 20,000
    expect(classicWinOut).toBeDefined()
    expect(classicWinOut!.simCount).toBeGreaterThan(90)
    expect(classicWinOut!.simCount).toBeLessThan(210)
    // Weighted mode (with Beta sampling) has much heavier tails (>2x classic's 6-0 sim count)
    expect(weightedWinOut!.simCount).toBeGreaterThan(classicWinOut!.simCount * 2)
  })

  it("configures empirical otLoserGoals (3 Fall / 5 Summer) and preserves target OT+SO rate under Beta sampling", () => {
    expect(BASH_CALIBRATION.fall.otLoserGoals).toBe(3)
    expect(BASH_CALIBRATION.summer.otLoserGoals).toBe(5)
    expect(BASH_CALIBRATION.fall.strengthConcentration).toBe(1.5)

    // Verify realized OT+SO share in weighted mode (with Beta sampling) stays close to 12.0% Fall target
    const teams = ["a", "b", "c", "d"]
    const games = buildSyntheticSeason(teams, 4, 2)
    const snap = computePlayoffOdds({
      seasonId: "test-extranorm",
      seasonName: "ExtraNorm Check",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games,
      mode: "weighted",
      iterations: 20_000,
      includeTimeline: false,
      includeTailProbes: false,
    })
    expect(snap.bigGames.length).toBeGreaterThan(0)
    let otSum = 0
    let totalSum = 0
    for (const bg of snap.bigGames) {
      otSum += bg.outcomeSampleCounts.away_ot + bg.outcomeSampleCounts.home_ot
      totalSum +=
        bg.outcomeSampleCounts.away_reg +
        bg.outcomeSampleCounts.away_ot +
        bg.outcomeSampleCounts.home_ot +
        bg.outcomeSampleCounts.home_reg
    }
    const realizedExtraPct = (otSum / totalSum) * 100
    // Should be close to 12% target (not drifted down to ~9-10%)
    expect(realizedExtraPct).toBeGreaterThan(10.8)
    expect(realizedExtraPct).toBeLessThan(13.5)
  })
})

describe("postseason bracket simulation & round odds", () => {
  it("resolves bracket plans for Fall, Summer (keeping Make Playoffs ring), and 0-game seasons", () => {
    // 7-team Fall (5 playoff spots): 4 rings, Bo1 Play-In, Bo3 Semis & Finals
    const fall7 = resolveBracketPlan(
      resolvePlayoffFormat({ seasonType: "fall", seasonStatus: "active", configuredPlayoffTeams: 5, teamCount: 7 }),
      "fall"
    )
    expect(fall7.rounds.map((r) => [r.key, r.slots])).toEqual([
      ["makePlayoffs", 5],
      ["makeSemis", 4],
      ["makeFinals", 2],
      ["winCup", 1],
    ])
    expect(fall7.playInWinsNeeded).toBe(1)
    expect(fall7.semiWinsNeeded).toBe(2)
    expect(fall7.finalWinsNeeded).toBe(2)

    // 6-team Fall (4 playoff spots): 3 rings, Bo3 Semis & Finals
    const fall6 = resolveBracketPlan(
      resolvePlayoffFormat({ seasonType: "fall", seasonStatus: "active", configuredPlayoffTeams: 4, teamCount: 6 }),
      "fall"
    )
    expect(fall6.rounds.map((r) => [r.key, r.slots])).toEqual([
      ["makePlayoffs", 4],
      ["makeFinals", 2],
      ["winCup", 1],
    ])
    expect(fall6.semiWinsNeeded).toBe(2)
    expect(fall6.finalWinsNeeded).toBe(2)

    // 6-team Summer (all qualify): 4 rings INCLUDING Make Playoffs, single-elim
    const summer6 = resolveBracketPlan(
      resolvePlayoffFormat({ seasonType: "summer", seasonStatus: "active", configuredPlayoffTeams: 6, teamCount: 6 }),
      "summer"
    )
    expect(summer6.rounds.map((r) => [r.key, r.slots])).toEqual([
      ["makePlayoffs", 6],
      ["makeSemis", 4],
      ["makeFinals", 2],
      ["winCup", 1],
    ])
    expect(summer6.qfWinsNeeded).toBe(1)
    expect(summer6.semiWinsNeeded).toBe(1)
    expect(summer6.finalWinsNeeded).toBe(1)

    // 4-team Summer (all qualify): 3 rings INCLUDING Make Playoffs
    const summer4 = resolveBracketPlan(
      resolvePlayoffFormat({ seasonType: "summer", seasonStatus: "active", configuredPlayoffTeams: 4, teamCount: 4 }),
      "summer"
    )
    expect(summer4.rounds.map((r) => [r.key, r.slots])).toEqual([
      ["makePlayoffs", 4],
      ["makeFinals", 2],
      ["winCup", 1],
    ])

    // 0-game empty season guard
    const empty = resolveBracketPlan(
      resolvePlayoffFormat({ seasonType: "fall", seasonStatus: "active", teamCount: 0 }),
      "fall"
    )
    expect(empty.rounds).toEqual([])
  })

  it("infers series length from scheduled tbd games while preserving Fall Bo3 default on single upcoming Game 1", () => {
    const format7 = resolvePlayoffFormat({
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 5,
      teamCount: 7,
    })

    // Only Game 1 of an upcoming Fall semifinal is scheduled so far -> keep Bo3 default (2 wins)
    const singleUpcomingSemi: PlayoffBracketGame[] = [
      {
        id: "g1",
        date: "2027-04-17",
        awaySlug: "tbd",
        homeSlug: "tbd",
        awayScore: null,
        homeScore: null,
        status: "upcoming",
        bracketRound: "semifinal",
        seriesId: "sf-a",
        seriesGameNumber: 1,
      },
    ]
    const planGuard = resolveBracketPlan(format7, "fall", singleUpcomingSemi)
    expect(planGuard.semiWinsNeeded).toBe(2)

    // Explicit 5-game series inferred from maxSeriesGameNumber
    const bo5Final: PlayoffBracketGame[] = [
      {
        id: "g2",
        date: "2027-05-01",
        awaySlug: "tbd",
        homeSlug: "tbd",
        awayScore: null,
        homeScore: null,
        status: "upcoming",
        bracketRound: "final",
        seriesId: "final",
        seriesGameNumber: 5,
      },
    ]
    const planBo5 = resolveBracketPlan(format7, "fall", bo5Final)
    expect(planBo5.finalWinsNeeded).toBe(3)
  })

  it("conserves round probability sums, maintains per-team monotonicity, and keeps regular-season stateHash/odds isolated", () => {
    const teams = ["seals", "loons", "yetis", "reign", "haze", "rink-rats", "landsharks"]
    const games = buildSyntheticSeason(teams, 3, 4)

    const scheduledPlayoffs: PlayoffBracketGame[] = [
      { id: "po1", date: "2027-04-11", awaySlug: "tbd", homeSlug: "tbd", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "play-in", seriesId: "play-in", seriesGameNumber: 1 },
      { id: "po2", date: "2027-04-17", awaySlug: "tbd", homeSlug: "tbd", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-a", seriesGameNumber: 1 },
      { id: "po3", date: "2027-04-18", awaySlug: "tbd", homeSlug: "tbd", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-a", seriesGameNumber: 2 },
      { id: "po4", date: "2027-04-24", awaySlug: "tbd", homeSlug: "tbd", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-a", seriesGameNumber: 3 },
    ]

    const snapNoPo = computePlayoffOdds({
      seasonId: "bash-2026-2027",
      seasonName: "BASH 2026-2027",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 5,
      games,
      mode: "weighted",
      iterations: 10_000,
      includeTimeline: false,
      includeTailProbes: false,
    })

    const snapWithUpcomingPo = computePlayoffOdds({
      seasonId: "bash-2026-2027",
      seasonName: "BASH 2026-2027",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 5,
      games,
      playoffGames: scheduledPlayoffs,
      mode: "weighted",
      iterations: 10_000,
      includeTimeline: false,
      includeTailProbes: false,
    })

    // Upcoming placeholder playoffGames must NOT perturb baseline stateHash or regular-season odds
    expect(snapWithUpcomingPo.stateHash).toBe(snapNoPo.stateHash)
    expect(snapWithUpcomingPo.teams.map((t) => t.playoffPct)).toEqual(snapNoPo.teams.map((t) => t.playoffPct))
    expect(snapWithUpcomingPo.teams.map((t) => t.seedPcts)).toEqual(snapNoPo.teams.map((t) => t.seedPcts))
    expect(snapWithUpcomingPo.playoffGames).toEqual(scheduledPlayoffs)

    // Round descriptors & probability conservation (500 / 400 / 200 / 100)
    expect(snapNoPo.playoffRounds?.map((r) => r.key)).toEqual([
      "makePlayoffs",
      "makeSemis",
      "makeFinals",
      "winCup",
    ])
    const sumKey = (k: "makePlayoffs" | "makeSemis" | "makeFinals" | "winCup") =>
      snapNoPo.teams.reduce((acc, t) => acc + (t.roundPcts?.[k] ?? 0), 0)

    expect(sumKey("makePlayoffs")).toBeGreaterThan(499)
    expect(sumKey("makePlayoffs")).toBeLessThan(501)
    expect(sumKey("makeSemis")).toBeGreaterThan(399)
    expect(sumKey("makeSemis")).toBeLessThan(401)
    expect(sumKey("makeFinals")).toBeGreaterThan(199)
    expect(sumKey("makeFinals")).toBeLessThan(201)
    expect(sumKey("winCup")).toBeGreaterThan(99.5)
    expect(sumKey("winCup")).toBeLessThan(100.5)

    // Per-team monotonicity & winCupPct mirror
    for (const t of snapNoPo.teams) {
      const rp = t.roundPcts!
      expect(rp.makePlayoffs!).toBeGreaterThanOrEqual(rp.makeSemis!)
      expect(rp.makeSemis!).toBeGreaterThanOrEqual(rp.makeFinals!)
      expect(rp.makeFinals!).toBeGreaterThanOrEqual(rp.winCup!)
      expect(t.winCupPct).toBe(rp.winCup)
    }

    // Top team beats bottom team in Cup odds
    const seals = snapNoPo.teams.find((t) => t.slug === "seals")!
    const landsharks = snapNoPo.teams.find((t) => t.slug === "landsharks")!
    expect(seals.winCupPct!).toBeGreaterThan(landsharks.winCupPct!)
  })

  it("keeps the Make Playoffs ring at 100% for every team in Summer League and preserves round sums", () => {
    const teams = ["a", "b", "c", "d", "e", "f"]
    const games = buildSyntheticSeason(teams, 2, 2)
    const snap = computePlayoffOdds({
      seasonId: "2026-summer",
      seasonName: "2026 Summer",
      seasonType: "summer",
      seasonStatus: "active",
      configuredPlayoffTeams: 6,
      games,
      mode: "weighted",
      iterations: 10_000,
      includeTimeline: false,
      includeTailProbes: false,
    })

    expect(snap.playoffRounds?.map((r) => r.key)).toEqual([
      "makePlayoffs",
      "makeSemis",
      "makeFinals",
      "winCup",
    ])
    for (const t of snap.teams) {
      expect(t.roundPcts?.makePlayoffs).toBe(100)
    }
    const sumSemis = snap.teams.reduce((s, t) => s + (t.roundPcts?.makeSemis ?? 0), 0)
    const sumFinals = snap.teams.reduce((s, t) => s + (t.roundPcts?.makeFinals ?? 0), 0)
    const sumCup = snap.teams.reduce((s, t) => s + (t.winCupPct ?? 0), 0)
    expect(sumSemis).toBeGreaterThan(399)
    expect(sumSemis).toBeLessThan(401)
    expect(sumFinals).toBeGreaterThan(199)
    expect(sumFinals).toBeLessThan(201)
    expect(sumCup).toBeGreaterThan(99.5)
    expect(sumCup).toBeLessThan(100.5)
  })

  it("stores roundPcts and winCupPct at round3 precision so alive <0.1% longshots stay > 0 and What-If shifts Cup odds", () => {
    // 6-team Fall (top 4): make team "f" 0-8 (huge GD deficit) with 2 remaining games while top 4 are strong
    const teams = ["a", "b", "c", "d", "e", "f"]
    const games: PlayoffSimGame[] = []
    let gid = 1
    for (let r = 0; r < 2; r++) {
      for (let i = 0; i < teams.length; i++) {
        for (let j = i + 1; j < teams.length; j++) {
          const isFinal = !(r === 1 && (i >= 4 || j >= 4))
          const away = teams[i]
          const home = teams[j]
          games.push(
            makeGame({
              id: `g${gid++}`,
              date: `2026-11-${String(1 + (gid % 20)).padStart(2, "0")}`,
              awaySlug: away,
              homeSlug: home,
              awayScore: isFinal ? (i < j ? 7 : 1) : null,
              homeScore: isFinal ? (i < j ? 1 : 7) : null,
              status: isFinal ? "final" : "upcoming",
            })
          )
        }
      }
    }

    const baseSnap = computePlayoffOdds({
      seasonId: "test-precision",
      seasonName: "Precision",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 4,
      games,
      mode: "weighted",
      iterations: 20_000,
      includeTimeline: false,
      includeTailProbes: false,
    })

    // Check 3-decimal granularity is preserved (not rounded to integer/1-decimal multiples only)
    const hasSubTenthPrecision = baseSnap.teams.some((t) => {
      const pct = t.winCupPct ?? 0
      return pct > 0 && Math.abs(pct * 10 - Math.round(pct * 10)) > 1e-6
    })
    expect(hasSubTenthPrecision).toBe(true)

    // Locking an upcoming game shifts winCupPct deterministically
    const upcoming = games.find((g) => g.status === "upcoming")!
    const lockedSnap = computePlayoffOdds({
      seasonId: "test-precision",
      seasonName: "Precision",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 4,
      games,
      mode: "weighted",
      iterations: 20_000,
      includeTimeline: false,
      includeTailProbes: false,
      lockedOutcomes: { [upcoming.id]: "home_reg" },
    })
    expect(lockedSnap.stateHash).not.toBe(baseSnap.stateHash)
    const anyCupChanged = baseSnap.teams.some((bt) => {
      const lt = lockedSnap.teams.find((t) => t.slug === bt.slug)!
      return lt.winCupPct !== bt.winCupPct
    })
    expect(anyCupChanged).toBe(true)
  })

  it("resolves exact completed postseason outcomes with bracket metadata (2026-summer shape)", () => {
    const teams = ["a", "b", "c", "d", "e", "f"]
    const games = buildSyntheticSeason(teams, 2, 100) // all final
    const playoffGames: PlayoffBracketGame[] = [
      { id: "p1", date: "2026-08-15", time: "9:00am", awaySlug: "e", homeSlug: "d", awayScore: 4, homeScore: 5, status: "final", gameType: "playoff", bracketRound: "quarterfinal", seriesId: "qf-b", seriesGameNumber: 1 },
      { id: "p2", date: "2026-08-15", time: "10:00am", awaySlug: "f", homeSlug: "c", awayScore: 3, homeScore: 7, status: "final", gameType: "playoff", bracketRound: "quarterfinal", seriesId: "qf-d", seriesGameNumber: 1 },
      { id: "p3", date: "2026-08-15", time: "11:00am", awaySlug: "c", homeSlug: "a", awayScore: 6, homeScore: 3, status: "final", gameType: "playoff", bracketRound: "semifinal", seriesId: "sf-a", seriesGameNumber: 1 },
      { id: "p4", date: "2026-08-15", time: "12:00pm", awaySlug: "d", homeSlug: "b", awayScore: 4, homeScore: 5, status: "final", gameType: "playoff", bracketRound: "semifinal", seriesId: "sf-b", seriesGameNumber: 1 },
      { id: "p5", date: "2026-08-15", time: "1:00pm", awaySlug: "c", homeSlug: "b", awayScore: 9, homeScore: 5, status: "final", gameType: "playoff", bracketRound: "final", seriesId: "final", seriesGameNumber: 1 },
    ]

    const snap = computePlayoffOdds({
      seasonId: "2026-summer",
      seasonName: "2026 Summer",
      seasonType: "summer",
      seasonStatus: "completed",
      configuredPlayoffTeams: 6,
      actualPlayoffTeamCount: 6,
      games,
      playoffGames,
      mode: "weighted",
      iterations: 2_000,
      includeTimeline: false,
      includeTailProbes: false,
    })

    const bySlug = Object.fromEntries(snap.teams.map((t) => [t.slug, t]))
    expect(snap.championSlug).toBe("c")
    for (const slug of teams) {
      expect(bySlug[slug].roundPcts?.makePlayoffs).toBe(100)
    }
    expect(bySlug.a.roundPcts?.makeSemis).toBe(100)
    expect(bySlug.b.roundPcts?.makeSemis).toBe(100)
    expect(bySlug.c.roundPcts?.makeSemis).toBe(100)
    expect(bySlug.d.roundPcts?.makeSemis).toBe(100)
    expect(bySlug.e.roundPcts?.makeSemis).toBe(0)
    expect(bySlug.f.roundPcts?.makeSemis).toBe(0)

    expect(bySlug.c.roundPcts?.makeFinals).toBe(100)
    expect(bySlug.b.roundPcts?.makeFinals).toBe(100)
    expect(bySlug.a.roundPcts?.makeFinals).toBe(0)

    expect(bySlug.c.winCupPct).toBe(100)
    expect(bySlug.b.winCupPct).toBe(0)
  })

  it("reconstructs legacy completed Fall postseason outcomes chronologically without bracket metadata (2025-2026 shape)", () => {
    const teams = ["seals", "rink-rats", "yetis", "loons", "landsharks", "reign", "haze"]
    const games = buildSyntheticSeason(teams, 2, 100) // all final
    // Actual playoff participants are seals, rink-rats, yetis, loons, landsharks (even if an odd tiebreak occurred)
    const playoffGames: PlayoffBracketGame[] = [
      { id: "1708712", date: "2026-03-29", time: "11:00am", awaySlug: "loons", homeSlug: "landsharks", awayScore: 3, homeScore: 2, status: "final", gameType: "playoff", bracketRound: null, seriesId: null, seriesGameNumber: null },
      { id: "1708713", date: "2026-04-11", time: "10:00am", awaySlug: "yetis", homeSlug: "rink-rats", awayScore: 0, homeScore: 5, status: "final", gameType: "playoff", bracketRound: null, seriesId: null, seriesGameNumber: null },
      { id: "1708714", date: "2026-04-11", time: "12:00pm", awaySlug: "loons", homeSlug: "seals", awayScore: 3, homeScore: 4, status: "final", gameType: "playoff", bracketRound: null, seriesId: null, seriesGameNumber: null },
      { id: "1708715", date: "2026-04-12", time: "10:00am", awaySlug: "rink-rats", homeSlug: "yetis", awayScore: 4, homeScore: 3, status: "final", gameType: "playoff", bracketRound: null, seriesId: null, seriesGameNumber: null },
      { id: "1708716", date: "2026-04-12", time: "12:00pm", awaySlug: "seals", homeSlug: "loons", awayScore: 1, homeScore: 4, status: "final", gameType: "playoff", bracketRound: null, seriesId: null, seriesGameNumber: null },
      { id: "1708717", date: "2026-04-18", time: "11:00am", awaySlug: "loons", homeSlug: "seals", awayScore: 6, homeScore: 4, status: "final", gameType: "playoff", bracketRound: null, seriesId: null, seriesGameNumber: null },
      { id: "1708719", date: "2026-04-19", time: "11:00am", awaySlug: "rink-rats", homeSlug: "loons", awayScore: 6, homeScore: 2, status: "final", gameType: "playoff", bracketRound: null, seriesId: null, seriesGameNumber: null },
      { id: "1708720", date: "2026-04-25", time: "11:00am", awaySlug: "rink-rats", homeSlug: "loons", awayScore: 2, homeScore: 8, status: "final", gameType: "playoff", bracketRound: null, seriesId: null, seriesGameNumber: null },
      { id: "1708721", date: "2026-04-26", time: "11:00am", awaySlug: "loons", homeSlug: "rink-rats", awayScore: 5, homeScore: 4, status: "final", gameType: "playoff", bracketRound: null, seriesId: null, seriesGameNumber: null },
    ]

    const snap = computePlayoffOdds({
      seasonId: "2025-2026",
      seasonName: "BASH 2025-2026",
      seasonType: "fall",
      seasonStatus: "completed",
      configuredPlayoffTeams: 4,
      actualPlayoffTeamCount: 5,
      games,
      playoffGames,
      mode: "weighted",
      iterations: 2_000,
      includeTimeline: false,
      includeTailProbes: false,
    })

    const bySlug = Object.fromEntries(snap.teams.map((t) => [t.slug, t]))
    expect(snap.championSlug).toBe("loons")
    expect(snap.teams.reduce((s, t) => s + (t.roundPcts?.makePlayoffs ?? 0), 0)).toBe(500)
    expect(snap.teams.reduce((s, t) => s + (t.roundPcts?.makeSemis ?? 0), 0)).toBe(400)
    expect(snap.teams.reduce((s, t) => s + (t.roundPcts?.makeFinals ?? 0), 0)).toBe(200)
    expect(snap.teams.reduce((s, t) => s + (t.winCupPct ?? 0), 0)).toBe(100)

    expect(bySlug.landsharks.roundPcts?.makePlayoffs).toBe(100)
    expect(bySlug.landsharks.roundPcts?.makeSemis).toBe(0)
    expect(bySlug.seals.roundPcts?.makeSemis).toBe(100)
    expect(bySlug.yetis.roundPcts?.makeSemis).toBe(100)
    expect(bySlug["rink-rats"].roundPcts?.makeFinals).toBe(100)
    expect(bySlug.loons.winCupPct).toBe(100)
    expect(bySlug.reign.roundPcts?.makePlayoffs).toBe(0)
  })

  it("reconstructs legacy completed same-day Summer playoffs ordered by time (2025-summer shape)", () => {
    const teams = ["a", "b", "c", "d", "e", "f"]
    const games = buildSyntheticSeason(teams, 2, 100) // all final
    // Deliberately use IDs where lexicographic sort ("g10" < "g9") would fail if time weren't used!
    const playoffGames: PlayoffBracketGame[] = [
      { id: "g9", date: "2025-08-23", time: "9:00am", awaySlug: "f", homeSlug: "c", awayScore: 7, homeScore: 8, status: "final", gameType: "regular", bracketRound: null, seriesId: null, seriesGameNumber: null },
      { id: "g8", date: "2025-08-23", time: "10:00am", awaySlug: "e", homeSlug: "d", awayScore: 5, homeScore: 7, status: "final", gameType: "regular", bracketRound: null, seriesId: null, seriesGameNumber: null },
      { id: "g7", date: "2025-08-23", time: "11:00am", awaySlug: "d", homeSlug: "a", awayScore: 7, homeScore: 3, status: "final", gameType: "regular", bracketRound: null, seriesId: null, seriesGameNumber: null },
      { id: "g6", date: "2025-08-23", time: "12:00pm", awaySlug: "c", homeSlug: "b", awayScore: 10, homeScore: 3, status: "final", gameType: "regular", bracketRound: null, seriesId: null, seriesGameNumber: null },
      { id: "g10", date: "2025-08-23", time: "1:00pm", awaySlug: "d", homeSlug: "c", awayScore: 8, homeScore: 9, status: "final", gameType: "regular", bracketRound: null, seriesId: null, seriesGameNumber: null },
    ]

    const snap = computePlayoffOdds({
      seasonId: "2025-summer",
      seasonName: "2025 Summer",
      seasonType: "summer",
      seasonStatus: "completed",
      configuredPlayoffTeams: 6,
      actualPlayoffTeamCount: 6,
      games,
      playoffGames,
      mode: "weighted",
      iterations: 2_000,
      includeTimeline: false,
      includeTailProbes: false,
    })

    const bySlug = Object.fromEntries(snap.teams.map((t) => [t.slug, t]))
    expect(snap.championSlug).toBe("c")
    expect(bySlug.c.winCupPct).toBe(100)
    expect(bySlug.d.roundPcts?.makeFinals).toBe(100)
    expect(bySlug.a.roundPcts?.makeSemis).toBe(100)
    expect(bySlug.b.roundPcts?.makeSemis).toBe(100)
    expect(bySlug.e.roundPcts?.makeSemis).toBe(0)
    expect(bySlug.f.roundPcts?.makeSemis).toBe(0)
    for (const slug of teams) expect(bySlug[slug].roundPcts?.makePlayoffs).toBe(100)
  })

  it("does not name a champion on a completed Fall season when a metadata-tagged Bo3 Finals is unclinched (1-0)", () => {
    const teams = ["a", "b", "c", "d", "e", "f"]
    const games = buildSyntheticSeason(teams, 2, 100) // all final
    const playoffGames: PlayoffBracketGame[] = [
      { id: "sfa1", date: "2026-04-11", awaySlug: "d", homeSlug: "a", awayScore: 1, homeScore: 4, status: "final", bracketRound: "semifinal", seriesId: "sf-a", seriesGameNumber: 1 },
      { id: "sfa2", date: "2026-04-12", awaySlug: "a", homeSlug: "d", awayScore: 5, homeScore: 2, status: "final", bracketRound: "semifinal", seriesId: "sf-a", seriesGameNumber: 2 },
      { id: "sfb1", date: "2026-04-11", awaySlug: "c", homeSlug: "b", awayScore: 2, homeScore: 3, status: "final", bracketRound: "semifinal", seriesId: "sf-b", seriesGameNumber: 1 },
      { id: "sfb2", date: "2026-04-12", awaySlug: "b", homeSlug: "c", awayScore: 4, homeScore: 1, status: "final", bracketRound: "semifinal", seriesId: "sf-b", seriesGameNumber: 2 },
      // Best-of-3 Finals: only Game 1 recorded, Games 2 & 3 still upcoming
      { id: "fin1", date: "2026-04-18", awaySlug: "b", homeSlug: "a", awayScore: 2, homeScore: 5, status: "final", bracketRound: "final", seriesId: "final", seriesGameNumber: 1 },
      { id: "fin2", date: "2026-04-19", awaySlug: "a", homeSlug: "b", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "final", seriesId: "final", seriesGameNumber: 2 },
      { id: "fin3", date: "2026-04-25", awaySlug: "b", homeSlug: "a", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "final", seriesId: "final", seriesGameNumber: 3 },
    ]

    const snap = computePlayoffOdds({
      seasonId: "2025-2026-unclinched-meta",
      seasonName: "BASH 2025-2026",
      seasonType: "fall",
      seasonStatus: "completed",
      configuredPlayoffTeams: 4,
      actualPlayoffTeamCount: 4,
      games,
      playoffGames,
      mode: "weighted",
      iterations: 2_000,
      includeTimeline: false,
      includeTailProbes: false,
    })

    const bySlug = Object.fromEntries(snap.teams.map((t) => [t.slug, t]))
    expect(snap.championSlug).toBeNull()
    expect(bySlug.a.roundPcts?.makeFinals).toBe(100)
    expect(bySlug.b.roundPcts?.makeFinals).toBe(100)
    expect(bySlug.a.winCupPct).toBe(0)
    expect(bySlug.b.winCupPct).toBe(0)
  })

  it("does not name a champion on a legacy completed Fall season when only 1 Finals game was recorded", () => {
    const teams = ["a", "b", "c", "d", "e", "f"]
    const games = buildSyntheticSeason(teams, 2, 100) // all final
    const playoffGames: PlayoffBracketGame[] = [
      { id: "g1", date: "2026-04-11", time: "10:00am", awaySlug: "d", homeSlug: "a", awayScore: 1, homeScore: 4, status: "final", gameType: "playoff", bracketRound: null, seriesId: null, seriesGameNumber: null },
      { id: "g2", date: "2026-04-12", time: "10:00am", awaySlug: "a", homeSlug: "d", awayScore: 5, homeScore: 2, status: "final", gameType: "playoff", bracketRound: null, seriesId: null, seriesGameNumber: null },
      { id: "g3", date: "2026-04-11", time: "12:00pm", awaySlug: "c", homeSlug: "b", awayScore: 2, homeScore: 3, status: "final", gameType: "playoff", bracketRound: null, seriesId: null, seriesGameNumber: null },
      { id: "g4", date: "2026-04-12", time: "12:00pm", awaySlug: "b", homeSlug: "c", awayScore: 4, homeScore: 1, status: "final", gameType: "playoff", bracketRound: null, seriesId: null, seriesGameNumber: null },
      // Only 1 Finals game recorded (not enough to clinch Fall Bo3)
      { id: "g5", date: "2026-04-18", time: "11:00am", awaySlug: "b", homeSlug: "a", awayScore: 2, homeScore: 5, status: "final", gameType: "playoff", bracketRound: null, seriesId: null, seriesGameNumber: null },
    ]

    const snap = computePlayoffOdds({
      seasonId: "2025-2026-unclinched-legacy",
      seasonName: "BASH 2025-2026",
      seasonType: "fall",
      seasonStatus: "completed",
      configuredPlayoffTeams: 4,
      actualPlayoffTeamCount: 4,
      games,
      playoffGames,
      mode: "weighted",
      iterations: 2_000,
      includeTimeline: false,
      includeTailProbes: false,
    })

    const bySlug = Object.fromEntries(snap.teams.map((t) => [t.slug, t]))
    expect(snap.championSlug).toBeNull()
    expect(bySlug.a.roundPcts?.makeFinals).toBe(100)
    expect(bySlug.b.roundPcts?.makeFinals).toBe(100)
    expect(bySlug.a.winCupPct).toBe(0)
    expect(bySlug.b.winCupPct).toBe(0)
  })

  it("simulates live in-progress playoffs with partial Bo3 scores, Game-1-only resolved tbd series, and conditional playoff stateHash", () => {
    const teams = ["a", "b", "c", "d", "e", "f", "g"]
    const games = buildSyntheticSeason(teams, 2, 100) // all regular-season games final; seed order a,b,c,d,e,f,g
    const baseUpcomingPo: PlayoffBracketGame[] = [
      { id: "pi1", date: "2027-04-11", awaySlug: "e", homeSlug: "d", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "play-in", seriesId: "play-in", seriesGameNumber: 1 },
      { id: "sfa1", date: "2027-04-17", awaySlug: "tbd", homeSlug: "a", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-a", seriesGameNumber: 1 },
      { id: "sfa2", date: "2027-04-18", awaySlug: "tbd", homeSlug: "tbd", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-a", seriesGameNumber: 2 },
      { id: "sfa3", date: "2027-04-24", awaySlug: "tbd", homeSlug: "tbd", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-a", seriesGameNumber: 3 },
      { id: "sfb1", date: "2027-04-17", awaySlug: "c", homeSlug: "b", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-b", seriesGameNumber: 1 },
      { id: "sfb2", date: "2027-04-18", awaySlug: "b", homeSlug: "c", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-b", seriesGameNumber: 2 },
      { id: "sfb3", date: "2027-04-24", awaySlug: "c", homeSlug: "b", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-b", seriesGameNumber: 3 },
      { id: "fin1", date: "2027-04-25", awaySlug: "tbd", homeSlug: "tbd", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "final", seriesId: "final", seriesGameNumber: 1 },
      { id: "fin2", date: "2027-05-01", awaySlug: "tbd", homeSlug: "tbd", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "final", seriesId: "final", seriesGameNumber: 2 },
      { id: "fin3", date: "2027-05-02", awaySlug: "tbd", homeSlug: "tbd", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "final", seriesId: "final", seriesGameNumber: 3 },
    ]
    // Now Play-In is final (e beat d!) and sf-a Game 1 is final (e leads a 1-0!), while sf-a Games 2-3 still say tbd!
    const livePo: PlayoffBracketGame[] = baseUpcomingPo.map((g) => {
      if (g.id === "pi1") return { ...g, awayScore: 4, homeScore: 2, status: "final" }
      if (g.id === "sfa1") return { ...g, awaySlug: "e", homeSlug: "a", awayScore: 3, homeScore: 1, status: "final" }
      return g
    })

    const snapUpcoming = computePlayoffOdds({
      seasonId: "bash-2026-2027",
      seasonName: "BASH 2026-2027",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 5,
      games,
      playoffGames: baseUpcomingPo,
      mode: "50_50",
      iterations: 20_000,
      includeTimeline: false,
      includeTailProbes: false,
    })

    const snapLive = computePlayoffOdds({
      seasonId: "bash-2026-2027",
      seasonName: "BASH 2026-2027",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 5,
      games,
      playoffGames: livePo,
      mode: "50_50",
      iterations: 20_000,
      includeTimeline: false,
      includeTailProbes: false,
    })

    // stateHash changes once a playoff game is final
    expect(snapLive.stateHash).not.toBe(snapUpcoming.stateHash)
    expect(snapLive.championSlug).toBeNull()

    const bySlug = Object.fromEntries(snapLive.teams.map((t) => [t.slug, t]))
    // Play-In loser d is eliminated from inner rounds
    expect(bySlug.d.roundPcts?.makePlayoffs).toBe(100)
    expect(bySlug.d.roundPcts?.makeSemis).toBe(0)
    expect(bySlug.d.roundPcts?.makeFinals).toBe(0)
    expect(bySlug.d.winCupPct).toBe(0)

    // e leads 1-0 in Bo3 under 50/50 -> ~75% to make finals (vs a ~25%)
    expect(bySlug.e.roundPcts?.makeSemis).toBe(100)
    expect(bySlug.e.roundPcts?.makeFinals).toBeGreaterThan(72)
    expect(bySlug.e.roundPcts?.makeFinals).toBeLessThan(78)
    expect(bySlug.a.roundPcts?.makeFinals).toBeGreaterThan(22)
    expect(bySlug.a.roundPcts?.makeFinals).toBeLessThan(28)

    // Clinched Final while seasonStatus === "active" sets championSlug
    const clinchedPo: PlayoffBracketGame[] = livePo.map((g) => {
      if (g.id === "sfa2") return { ...g, awaySlug: "a", homeSlug: "e", awayScore: 1, homeScore: 4, status: "final" }
      if (g.id === "sfb1") return { ...g, awayScore: 1, homeScore: 4, status: "final" }
      if (g.id === "sfb2") return { ...g, awayScore: 4, homeScore: 1, status: "final" }
      if (g.id === "fin1") return { ...g, awaySlug: "e", homeSlug: "b", awayScore: 5, homeScore: 2, status: "final" }
      if (g.id === "fin2") return { ...g, awaySlug: "b", homeSlug: "e", awayScore: 1, homeScore: 3, status: "final" }
      return g
    })
    const snapClinched = computePlayoffOdds({
      seasonId: "bash-2026-2027",
      seasonName: "BASH 2026-2027",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 5,
      games,
      playoffGames: clinchedPo,
      mode: "50_50",
      iterations: 2_000,
      includeTimeline: false,
      includeTailProbes: false,
    })
    expect(snapClinched.championSlug).toBe("e")
    expect(snapClinched.teams.find((t) => t.slug === "e")!.winCupPct).toBe(100)
  })

  it("simulates hypothetical postseason Cup odds on an early-ended completed season with 0 playoff games", () => {
    const teams = ["a", "b", "c", "d", "e", "f"]
    const games = buildSyntheticSeason(teams, 2, 3) // truncated completed season
    const snap = computePlayoffOdds({
      seasonId: "2019-2020",
      seasonName: "BASH 2019-2020",
      seasonType: "fall",
      seasonStatus: "completed",
      configuredPlayoffTeams: 4,
      games,
      playoffGames: [],
      mode: "weighted",
      iterations: 5_000,
      includeTimeline: false,
      includeTailProbes: false,
    })

    expect(snap.endedEarly).toBe(true)
    expect(snap.championSlug).toBeNull()
    const sumCup = snap.teams.reduce((s, t) => s + (t.winCupPct ?? 0), 0)
    expect(sumCup).toBeGreaterThan(99.5)
    expect(sumCup).toBeLessThan(100.5)
  })

  it("preserves Game-1 positional slots in live playoffs so tied #1/#2 seeds never hijack sf-a from the Play-In winner", () => {
    // Construct a completed regular season where "a" and "b" are identically tied through GF (draw-lots block [0..1])
    const teams = ["a", "b", "c", "d", "e", "f", "g"]
    const games: PlayoffSimGame[] = []
    let gid = 1
    // Single round-robin where a & b tie each other 3-3 (or split identical 2-round results)
    for (let r = 0; r < 2; r++) {
      for (let i = 0; i < teams.length; i++) {
        for (let j = i + 1; j < teams.length; j++) {
          let awayScore: number
          let homeScore: number
          if (i === 0 && j === 1) {
            // a and b split 4-2 identically across the two rounds
            awayScore = r === 0 ? 4 : 2
            homeScore = r === 0 ? 2 : 4
          } else if (i < 2 && j >= 2) {
            awayScore = 5
            homeScore = 2
          } else {
            awayScore = i < j ? 4 : 2
            homeScore = i < j ? 2 : 4
          }
          games.push(
            makeGame({
              id: `tg${gid++}`,
              date: `2026-11-${String(1 + (gid % 20)).padStart(2, "0")}`,
              awaySlug: teams[i],
              homeSlug: teams[j],
              awayScore,
              homeScore,
              status: "final",
            })
          )
        }
      }
    }

    // Play-in is upcoming (d vs e), sf-a has home="a" + away="tbd", sf-b has home="b" + away="c"
    const livePo: PlayoffBracketGame[] = [
      { id: "pi1", date: "2027-04-11", awaySlug: "e", homeSlug: "d", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "play-in", seriesId: "play-in", seriesGameNumber: 1 },
      { id: "sfa1", date: "2027-04-17", awaySlug: "tbd", homeSlug: "a", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-a", seriesGameNumber: 1 },
      { id: "sfb1", date: "2027-04-17", awaySlug: "c", homeSlug: "b", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-b", seriesGameNumber: 1 },
      { id: "fin1", date: "2027-04-25", awaySlug: "tbd", homeSlug: "tbd", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "final", seriesId: "final", seriesGameNumber: 1 },
    ]

    const snap = computePlayoffOdds({
      seasonId: "test-tied-live-po",
      seasonName: "Tied Live PO",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 5,
      games,
      playoffGames: livePo,
      mode: "50_50",
      iterations: 10_000,
      includeTimeline: false,
      includeTailProbes: false,
    })

    const bySlug = Object.fromEntries(snap.teams.map((t) => [t.slug, t]))
    // d and e MUST combine for 100% makeSemis (50% each under 50/50); b must never steal sf-a's play-in slot!
    const piCombinedSemis = (bySlug.d.roundPcts?.makeSemis ?? 0) + (bySlug.e.roundPcts?.makeSemis ?? 0)
    expect(piCombinedSemis).toBeCloseTo(100, 1)
    expect(bySlug.b.roundPcts?.makeSemis).toBe(100)
  })

  it("derives live-playoff makePlayoffs from seriesMap on resolved regular-season ties and conserves 6/7-spot live brackets", () => {
    // 1. Tie across the #5/#6 cut (teams e & f identically tied through GF); league placed e into play-in with d
    const teams7 = ["a", "b", "c", "d", "e", "f", "g"]
    const gamesTieCut: PlayoffSimGame[] = []
    let gid = 1
    for (let r = 0; r < 2; r++) {
      for (let i = 0; i < teams7.length; i++) {
        for (let j = i + 1; j < teams7.length; j++) {
          let awayScore: number
          let homeScore: number
          if (i === 4 && j === 5) {
            // e and f split 4-2 identically across the two rounds
            awayScore = r === 0 ? 4 : 2
            homeScore = r === 0 ? 2 : 4
          } else if ((i === 4 || i === 5) && j === 6) {
            awayScore = 5
            homeScore = 2
          } else if (i < 4 && (j === 4 || j === 5)) {
            awayScore = 5
            homeScore = 2
          } else {
            awayScore = i < j ? 4 : 2
            homeScore = i < j ? 2 : 4
          }
          gamesTieCut.push(
            makeGame({
              id: `tc${gid++}`,
              date: `2026-11-${String(1 + (gid % 20)).padStart(2, "0")}`,
              awaySlug: teams7[i],
              homeSlug: teams7[j],
              awayScore,
              homeScore,
              status: "final",
            })
          )
        }
      }
    }

    // e already won play-in over d -> e MUST have makePlayoffs = 100% (>= makeSemis = 100%) and f MUST have 0%!
    const liveCutTie: PlayoffBracketGame[] = [
      { id: "pi1", date: "2027-04-11", awaySlug: "e", homeSlug: "d", awayScore: 5, homeScore: 2, status: "final", bracketRound: "play-in", seriesId: "play-in", seriesGameNumber: 1 },
      { id: "sfa1", date: "2027-04-17", awaySlug: "e", homeSlug: "a", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-a", seriesGameNumber: 1 },
      { id: "sfb1", date: "2027-04-17", awaySlug: "c", homeSlug: "b", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-b", seriesGameNumber: 1 },
      { id: "fin1", date: "2027-04-25", awaySlug: "tbd", homeSlug: "tbd", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "final", seriesId: "final", seriesGameNumber: 1 },
    ]
    const cutSnap = computePlayoffOdds({
      seasonId: "test-live-cut-tie",
      seasonName: "Live Cut Tie",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 5,
      games: gamesTieCut,
      playoffGames: liveCutTie,
      mode: "50_50",
      iterations: 4_000,
      includeTimeline: false,
      includeTailProbes: false,
    })
    const cutBySlug = Object.fromEntries(cutSnap.teams.map((t) => [t.slug, t]))
    expect(cutBySlug.e.roundPcts?.makePlayoffs).toBe(100)
    expect(cutBySlug.e.roundPcts?.makeSemis).toBe(100)
    expect(cutBySlug.d.roundPcts?.makePlayoffs).toBe(100)
    expect(cutBySlug.d.roundPcts?.makeSemis).toBe(0)
    expect(cutBySlug.f.roundPcts?.makePlayoffs).toBe(0)
    for (const t of cutSnap.teams) {
      const rp = t.roundPcts!
      expect(rp.makePlayoffs!).toBeGreaterThanOrEqual(rp.makeSemis!)
      expect(rp.makeSemis!).toBeGreaterThanOrEqual(rp.makeFinals!)
      expect(rp.makeFinals!).toBeGreaterThanOrEqual(rp.winCup!)
    }

    // 2. Live 6-spot Summer bracket (qf-b finalized: e beats d; qf-d upcoming)
    const teams6 = ["a", "b", "c", "d", "e", "f"]
    const games6: PlayoffSimGame[] = []
    let g6id = 1
    for (let i = 0; i < teams6.length; i++) {
      for (let j = i + 1; j < teams6.length; j++) {
        games6.push(
          makeGame({
            id: `s6g${g6id++}`,
            date: `2026-07-${String(1 + (g6id % 20)).padStart(2, "0")}`,
            awaySlug: teams6[i],
            homeSlug: teams6[j],
            awayScore: 4,
            homeScore: 2,
            status: "final",
          })
        )
      }
    }
    const live6Po: PlayoffBracketGame[] = [
      { id: "qfb", date: "2026-08-10", awaySlug: "e", homeSlug: "d", awayScore: 6, homeScore: 3, status: "final", bracketRound: "quarterfinal", seriesId: "qf-b", seriesGameNumber: 1 },
      { id: "qfd", date: "2026-08-10", awaySlug: "f", homeSlug: "c", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "quarterfinal", seriesId: "qf-d", seriesGameNumber: 1 },
      { id: "sfa", date: "2026-08-17", awaySlug: "e", homeSlug: "a", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-a", seriesGameNumber: 1 },
      { id: "sfb", date: "2026-08-17", awaySlug: "tbd", homeSlug: "b", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-b", seriesGameNumber: 1 },
      { id: "fin", date: "2026-08-24", awaySlug: "tbd", homeSlug: "tbd", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "final", seriesId: "final", seriesGameNumber: 1 },
    ]
    const snap6 = computePlayoffOdds({
      seasonId: "test-live-6spot",
      seasonName: "Live 6 Spot",
      seasonType: "summer",
      seasonStatus: "active",
      configuredPlayoffTeams: null,
      games: games6,
      playoffGames: live6Po,
      mode: "50_50",
      iterations: 4_000,
      includeTimeline: false,
      includeTailProbes: false,
    })
    const sumSemis6 = snap6.teams.reduce((s, t) => s + (t.roundPcts?.makeSemis ?? 0), 0)
    const sumFinals6 = snap6.teams.reduce((s, t) => s + (t.roundPcts?.makeFinals ?? 0), 0)
    const sumCup6 = snap6.teams.reduce((s, t) => s + (t.winCupPct ?? 0), 0)
    expect(sumSemis6).toBeCloseTo(400, 1)
    expect(sumFinals6).toBeCloseTo(200, 1)
    expect(sumCup6).toBeCloseTo(100, 1)
    const s6BySlug = Object.fromEntries(snap6.teams.map((t) => [t.slug, t]))
    expect(s6BySlug.e.roundPcts?.makeSemis).toBe(100)
    expect(s6BySlug.d.roundPcts?.makeSemis).toBe(0)

    // 3. Live 7-spot Summer bracket (play-in finalized: g beats f)
    const live7Po: PlayoffBracketGame[] = [
      { id: "pi7", date: "2026-08-08", awaySlug: "g", homeSlug: "f", awayScore: 5, homeScore: 4, status: "final", bracketRound: "play-in", seriesId: "play-in", seriesGameNumber: 1 },
      { id: "qfb7", date: "2026-08-10", awaySlug: "e", homeSlug: "d", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "quarterfinal", seriesId: "qf-b", seriesGameNumber: 1 },
      { id: "qfd7", date: "2026-08-10", awaySlug: "g", homeSlug: "c", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "quarterfinal", seriesId: "qf-d", seriesGameNumber: 1 },
      { id: "sfa7", date: "2026-08-17", awaySlug: "tbd", homeSlug: "a", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-a", seriesGameNumber: 1 },
      { id: "sfb7", date: "2026-08-17", awaySlug: "tbd", homeSlug: "b", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-b", seriesGameNumber: 1 },
      { id: "fin7", date: "2026-08-24", awaySlug: "tbd", homeSlug: "tbd", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "final", seriesId: "final", seriesGameNumber: 1 },
    ]
    const snap7 = computePlayoffOdds({
      seasonId: "test-live-7spot",
      seasonName: "Live 7 Spot",
      seasonType: "summer",
      seasonStatus: "active",
      configuredPlayoffTeams: null,
      games: gamesTieCut,
      playoffGames: live7Po,
      mode: "50_50",
      iterations: 4_000,
      includeTimeline: false,
      includeTailProbes: false,
    })
    const s7BySlug = Object.fromEntries(snap7.teams.map((t) => [t.slug, t]))
    expect(s7BySlug.f.roundPcts?.makePlayoffs).toBe(100)
    expect(s7BySlug.f.roundPcts?.makeSemis).toBe(0)
    expect(s7BySlug.g.roundPcts?.makeSemis).toBeGreaterThan(40)
    expect(snap7.teams.reduce((s, t) => s + (t.winCupPct ?? 0), 0)).toBeCloseTo(100, 1)

    // 4. Sibling live series with tied #1/#2 seeds (sf-b = b vs c, sf-a = tbd vs tbd):
    // b must NOT be duplicated into sf-a (makeSemis <= 100%, sum(makeFinals) === 200%, a still gets sf-a)
    const teamsTiedTop = ["a", "b", "c", "d", "e", "f", "g"]
    const gamesTiedTop: PlayoffSimGame[] = []
    let tid = 1
    for (let r = 0; r < 2; r++) {
      for (let i = 0; i < teamsTiedTop.length; i++) {
        for (let j = i + 1; j < teamsTiedTop.length; j++) {
          let awayScore: number
          let homeScore: number
          if (i === 0 && j === 1) {
            awayScore = r === 0 ? 4 : 2
            homeScore = r === 0 ? 2 : 4
          } else if (i < 2 && j >= 2) {
            awayScore = 5
            homeScore = 2
          } else {
            awayScore = i < j ? 4 : 2
            homeScore = i < j ? 2 : 4
          }
          gamesTiedTop.push(
            makeGame({
              id: `tt${tid++}`,
              date: `2026-11-${String(1 + (tid % 20)).padStart(2, "0")}`,
              awaySlug: teamsTiedTop[i],
              homeSlug: teamsTiedTop[j],
              awayScore,
              homeScore,
              status: "final",
            })
          )
        }
      }
    }
    const siblingPartialPo: PlayoffBracketGame[] = [
      { id: "spi", date: "2027-04-11", awaySlug: "e", homeSlug: "d", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "play-in", seriesId: "play-in", seriesGameNumber: 1 },
      { id: "ssfa", date: "2027-04-17", awaySlug: "tbd", homeSlug: "tbd", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-a", seriesGameNumber: 1 },
      { id: "ssfb", date: "2027-04-17", awaySlug: "c", homeSlug: "b", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "semifinal", seriesId: "sf-b", seriesGameNumber: 1 },
      { id: "sfin", date: "2027-04-25", awaySlug: "tbd", homeSlug: "tbd", awayScore: null, homeScore: null, status: "upcoming", bracketRound: "final", seriesId: "final", seriesGameNumber: 1 },
    ]
    const sibSnap = computePlayoffOdds({
      seasonId: "test-sibling-tied-live",
      seasonName: "Sibling Tied Live",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 5,
      games: gamesTiedTop,
      playoffGames: siblingPartialPo,
      mode: "50_50",
      iterations: 4_000,
      includeTimeline: false,
      includeTailProbes: false,
    })
    const sibBySlug = Object.fromEntries(sibSnap.teams.map((t) => [t.slug, t]))
    expect(sibBySlug.a.roundPcts?.makeSemis).toBe(100)
    expect(sibBySlug.b.roundPcts?.makeSemis).toBe(100)
    expect(sibSnap.teams.reduce((s, t) => s + (t.roundPcts?.makeSemis ?? 0), 0)).toBeCloseTo(400, 1)
    expect(sibSnap.teams.reduce((s, t) => s + (t.roundPcts?.makeFinals ?? 0), 0)).toBeCloseTo(200, 1)
    expect(sibSnap.teams.reduce((s, t) => s + (t.winCupPct ?? 0), 0)).toBeCloseTo(100, 1)
  })
})
