import { describe, expect, it } from "vitest"
import { computeMatchupStats, roundWinOdds, type MatchupStatsGame } from "@/lib/fantasy/matchup-stats"
import { computePlayoffOdds } from "@/lib/playoff-odds"
import type { PlayoffSimGame } from "@/lib/playoff-odds-types"

const game = (overrides: Partial<MatchupStatsGame> = {}): MatchupStatsGame => ({
  homeTeam: "seals",
  awayTeam: "yetis",
  homeScore: 4,
  awayScore: 2,
  status: "final",
  isForfeit: false,
  hasShootout: false,
  gameType: "regular",
  ...overrides,
})

describe("computeMatchupStats", () => {
  it("gives 50/50 odds and no goal averages when no games have been played", () => {
    const upcoming = game({ status: "upcoming", homeScore: null, awayScore: null })
    const stats = computeMatchupStats([upcoming], "fall")

    expect(stats.teamGoalAverages).toEqual({})
    expect(stats.oddsForGame(upcoming)).toEqual({ away: 50, home: 50 })
  })

  it("computes GF/gm and GA/gm to one decimal place from non-forfeit final games", () => {
    const games: MatchupStatsGame[] = [
      game({ awayTeam: "yetis", homeTeam: "seals", awayScore: 5, homeScore: 2 }),
      game({ awayTeam: "yetis", homeTeam: "loons", awayScore: 4, homeScore: 1 }),
      game({ awayTeam: "seals", homeTeam: "loons", awayScore: 3, homeScore: 6 }),
    ]
    const stats = computeMatchupStats(games, "fall")

    expect(stats.teamGoalAverages.yetis).toEqual({ gp: 2, gfPerGame: 4.5, gaPerGame: 1.5 })
    expect(stats.teamGoalAverages.seals).toEqual({ gp: 2, gfPerGame: 2.5, gaPerGame: 5.5 })
    expect(stats.teamGoalAverages.loons).toEqual({ gp: 2, gfPerGame: 3.5, gaPerGame: 3.5 })
  })

  it("excludes forfeit games from both goal averages and win odds", () => {
    const games: MatchupStatsGame[] = [
      game({ awayTeam: "yetis", homeTeam: "seals", awayScore: 5, homeScore: 0, isForfeit: true }),
      game({ awayTeam: "yetis", homeTeam: "seals", awayScore: 3, homeScore: 3, isForfeit: true }),
    ]
    const upcoming = game({ awayTeam: "yetis", homeTeam: "seals", status: "upcoming", homeScore: null, awayScore: null })
    const stats = computeMatchupStats([...games, upcoming], "fall")

    expect(stats.teamGoalAverages).toEqual({})
    expect(stats.oddsForGame(upcoming)).toEqual({ away: 50, home: 50 })
  })

  it("handles mixed teams where one has played and the other has 0 GP (e.g. Week 1 bye)", () => {
    const played = game({ awayTeam: "yetis", homeTeam: "seals", awayScore: 6, homeScore: 1 })
    const next = game({ awayTeam: "yetis", homeTeam: "owls", status: "upcoming", homeScore: null, awayScore: null })
    const stats = computeMatchupStats([played, next], "fall")

    expect(stats.teamGoalAverages.yetis).toEqual({ gp: 1, gfPerGame: 6, gaPerGame: 1 })
    expect(stats.teamGoalAverages.owls).toBeUndefined()
    const odds = stats.oddsForGame(next)!
    expect(odds.away).toBeGreaterThan(50)
    expect(odds.away + odds.home).toBe(100)
  })

  it("strips the shootout-deciding goal from win-odds strength while keeping scoreboard GF/gm and GA/gm", () => {
    // 3-2 shootout win: scoreboard is 3 GF / 2 GA, open-play strength input is 2 GF / 2 GA (even -> 50/50).
    const shootoutGame = game({
      awayTeam: "yetis",
      homeTeam: "seals",
      awayScore: 3,
      homeScore: 2,
      hasShootout: true,
    })
    const rematch = game({ awayTeam: "yetis", homeTeam: "seals", status: "upcoming", homeScore: null, awayScore: null })
    const stats = computeMatchupStats([shootoutGame, rematch], "fall")

    expect(stats.teamGoalAverages.yetis).toEqual({ gp: 1, gfPerGame: 3, gaPerGame: 2 })
    expect(stats.teamGoalAverages.seals).toEqual({ gp: 1, gfPerGame: 2, gaPerGame: 3 })
    expect(stats.oddsForGame(rematch)).toEqual({ away: 50, home: 50 })
  })

  it("omits odds for final games (even with null scores), forfeits, same-team games, and placeholder/TBD matchups", () => {
    const finalGame = game({ status: "final", awayScore: 4, homeScore: 2 })
    const finalNullScores = game({ status: "final", awayScore: null, homeScore: null })
    const forfeitUpcoming = game({ status: "upcoming", awayScore: null, homeScore: null, isForfeit: true })
    const sameTeam = game({ awayTeam: "yetis", homeTeam: "yetis", status: "upcoming", awayScore: null, homeScore: null })
    const tbdGame = game({ awayTeam: "tbd", homeTeam: "yetis", status: "upcoming", homeScore: null, awayScore: null })
    const seedGame = game({ awayTeam: "seed-1", homeTeam: "yetis", status: "upcoming", homeScore: null, awayScore: null })
    const stats = computeMatchupStats([finalGame, finalNullScores, forfeitUpcoming, sameTeam, tbdGame, seedGame], "fall")

    expect(stats.oddsForGame(finalGame)).toBeNull()
    expect(stats.oddsForGame(finalNullScores)).toBeNull()
    expect(stats.oddsForGame(forfeitUpcoming)).toBeNull()
    expect(stats.oddsForGame(sameTeam)).toBeNull()
    expect(stats.oddsForGame(tbdGame)).toBeNull()
    expect(stats.oddsForGame(seedGame)).toBeNull()
  })

  it("rounds win odds symmetrically on exact .5 boundaries (zero home-field advantage)", () => {
    expect(roundWinOdds(0.5)).toEqual({ away: 50, home: 50 })
    expect(roundWinOdds(0.505)).toEqual({ away: 49, home: 51 })
    expect(roundWinOdds(0.495)).toEqual({ away: 51, home: 49 })
    expect(roundWinOdds(0.605)).toEqual({ away: 39, home: 61 })
    expect(roundWinOdds(0.395)).toEqual({ away: 61, home: 39 })
    expect(roundWinOdds(0.999)).toEqual({ away: 1, home: 99 })
    expect(roundWinOdds(0.001)).toEqual({ away: 99, home: 1 })
  })

  it("falls back to completed playoff games when no regular-season games exist", () => {
    const playoffFinal = game({ awayTeam: "yetis", homeTeam: "seals", awayScore: 6, homeScore: 1, gameType: "playoff" })
    const playoffNext = game({
      awayTeam: "yetis",
      homeTeam: "seals",
      status: "upcoming",
      awayScore: null,
      homeScore: null,
      gameType: "playoff",
    })
    const stats = computeMatchupStats([playoffFinal, playoffNext], "fall")

    expect(stats.teamGoalAverages.yetis).toEqual({ gp: 1, gfPerGame: 6, gaPerGame: 1 })
    expect(stats.teamGoalAverages.seals).toEqual({ gp: 1, gfPerGame: 1, gaPerGame: 6 })
    const odds = stats.oddsForGame(playoffNext)!
    expect(odds.away).toBeGreaterThan(50)
    expect(odds.away + odds.home).toBe(100)
  })

  it("matches playoff-odds win probabilities on a multi-team regular season and always sums to 100", () => {
    const simGames: PlayoffSimGame[] = [
      { id: "g1", date: "2026-10-10", time: "9:00a", location: "The Lick", awaySlug: "yetis", awayName: "Yetis", homeSlug: "loons", homeName: "Loons", awayScore: 6, homeScore: 1, status: "final", isOvertime: false, hasShootout: false, isForfeit: false },
      { id: "g2", date: "2026-10-10", time: "10:00a", location: "The Lick", awaySlug: "seals", awayName: "Seals", homeSlug: "reign", homeName: "Reign", awayScore: 2, homeScore: 4, status: "final", isOvertime: false, hasShootout: false, isForfeit: false },
      { id: "g3", date: "2026-10-17", time: "9:00a", location: "The Lick", awaySlug: "yetis", awayName: "Yetis", homeSlug: "seals", homeName: "Seals", awayScore: 5, homeScore: 2, status: "final", isOvertime: false, hasShootout: false, isForfeit: false },
      { id: "g4", date: "2026-10-17", time: "10:00a", location: "The Lick", awaySlug: "reign", awayName: "Reign", homeSlug: "loons", homeName: "Loons", awayScore: 4, homeScore: 3, status: "final", isOvertime: false, hasShootout: false, isForfeit: false },
      { id: "g5", date: "2026-10-24", time: "9:00a", location: "The Lick", awaySlug: "yetis", awayName: "Yetis", homeSlug: "loons", homeName: "Loons", awayScore: null, homeScore: null, status: "upcoming", isOvertime: false, hasShootout: false, isForfeit: false },
      { id: "g6", date: "2026-10-24", time: "10:00a", location: "The Lick", awaySlug: "seals", awayName: "Seals", homeSlug: "reign", homeName: "Reign", awayScore: null, homeScore: null, status: "upcoming", isOvertime: false, hasShootout: false, isForfeit: false },
    ]

    const snapshot = computePlayoffOdds({
      seasonId: "test-fall",
      seasonName: "Test Fall",
      seasonType: "fall",
      seasonStatus: "active",
      games: simGames,
      mode: "weighted",
      iterations: 2_000,
      includeTimeline: false,
      includeTailProbes: false,
    })

    const statsGames: MatchupStatsGame[] = simGames.map((g) => ({
      awayTeam: g.awaySlug,
      homeTeam: g.homeSlug,
      awayScore: g.awayScore,
      homeScore: g.homeScore,
      status: g.status,
      isForfeit: g.isForfeit,
      hasShootout: g.hasShootout,
      gameType: "regular",
    }))
    const stats = computeMatchupStats(statsGames, "fall")

    for (const bigGame of snapshot.bigGames) {
      const odds = stats.oddsForGame({
        awayTeam: bigGame.awaySlug,
        homeTeam: bigGame.homeSlug,
        awayScore: null,
        homeScore: null,
        status: "upcoming",
        isForfeit: false,
        gameType: "regular",
      })!
      expect(odds.away + odds.home).toBe(100)
      expect(Math.abs(odds.away - Math.round(bigGame.awayWinProb))).toBeLessThanOrEqual(1)
      expect(Math.abs(odds.home - Math.round(bigGame.homeWinProb))).toBeLessThanOrEqual(1)
    }
  })

  it("uses regular-season baseline for playoff games and respects summer vs fall calibration", () => {
    const regularGames: MatchupStatsGame[] = [
      game({ awayTeam: "yetis", homeTeam: "seals", awayScore: 7, homeScore: 2, gameType: "regular" }),
      game({ awayTeam: "yetis", homeTeam: "seals", awayScore: 6, homeScore: 1, gameType: "regular" }),
    ]
    const playoffUpcoming = game({
      awayTeam: "yetis",
      homeTeam: "seals",
      status: "upcoming",
      homeScore: null,
      awayScore: null,
      gameType: "playoff",
    })

    const fallStats = computeMatchupStats([...regularGames, playoffUpcoming], "fall")
    const summerStats = computeMatchupStats([...regularGames, playoffUpcoming], "summer")

    expect(fallStats.teamGoalAverages.yetis).toEqual({ gp: 2, gfPerGame: 6.5, gaPerGame: 1.5 })
    const fallOdds = fallStats.oddsForGame(playoffUpcoming)!
    const summerOdds = summerStats.oddsForGame(playoffUpcoming)!
    expect(fallOdds.away).toBeGreaterThan(55)
    expect(fallOdds.away + fallOdds.home).toBe(100)
    expect(summerOdds.away + summerOdds.home).toBe(100)
    // Summer has higher leagueMeanGoalsPerTeam (6.13 vs 3.73) and higher PythagenPuck power, producing distinct odds.
    expect(fallOdds.away).not.toBe(summerOdds.away)
  })
})
