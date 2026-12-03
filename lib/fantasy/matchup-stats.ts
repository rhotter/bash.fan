import {
  BASH_CALIBRATION,
  computeExtraTimeNorm,
  computeRegularGameWinProb,
  computeWeightedStrength,
  log5,
} from "@/lib/playoff-odds"
import type { SeasonKind } from "@/lib/playoff-odds-types"
import { isLegacyTeamSlug } from "@/lib/team-filters"

export interface GameWinOdds {
  /** Away win probability as a whole percentage (1–99), summing with `home` to 100. */
  away: number
  /** Home win probability as a whole percentage (1–99), summing with `away` to 100. */
  home: number
}

export interface TeamGoalAverage {
  /** Completed non-forfeit games played. */
  gp: number
  /** Average goals scored per game, rounded to 1 decimal place. */
  gfPerGame: number
  /** Average goals allowed per game, rounded to 1 decimal place. */
  gaPerGame: number
}

export interface MatchupStatsGame {
  homeTeam: string
  awayTeam: string
  homeScore: number | null
  awayScore: number | null
  status: string
  isForfeit: boolean
  hasShootout?: boolean
  gameType?: string
}

export interface MatchupStats {
  teamGoalAverages: Record<string, TeamGoalAverage>
  oddsForGame: (game: MatchupStatsGame) => GameWinOdds | null
}

export function isPlaceholderTeamSlug(slug: string): boolean {
  const normalized = slug.trim().toLowerCase()
  return normalized === "" || normalized === "tbd" || normalized.startsWith("seed-") || isLegacyTeamSlug(slug)
}

const round1 = (value: number) => Math.round(value * 10) / 10

export function roundWinOdds(homeProb: number): GameWinOdds {
  const clamp = (n: number) => Math.min(99, Math.max(1, n))
  if (homeProb >= 0.5) {
    const home = clamp(Math.round(homeProb * 100))
    return { away: 100 - home, home }
  }
  const away = clamp(Math.round((1 - homeProb) * 100))
  return { away, home: 100 - away }
}

const isCompletedRealGame = (game: MatchupStatsGame) =>
  game.status === "final" &&
  !game.isForfeit &&
  game.homeScore !== null &&
  game.awayScore !== null &&
  !isPlaceholderTeamSlug(game.homeTeam) &&
  !isPlaceholderTeamSlug(game.awayTeam)

/**
 * Computes per-team GF/gm & GA/gm averages and single-game win probabilities from season games,
 * matching the BASH PythagenPuck + Empirical Bayes + Log5 model used on /playoff-odds.
 */
export function computeMatchupStats(
  games: ReadonlyArray<MatchupStatsGame>,
  seasonType: SeasonKind = "fall"
): MatchupStats {
  const calibration = BASH_CALIBRATION[seasonType] ?? BASH_CALIBRATION.fall

  // Prefer regular-season games for stable strength and goal-rate baselines (including during playoff contests).
  const regularGames = games.filter(
    (g) => (g.gameType ?? "regular") === "regular" && !isPlaceholderTeamSlug(g.homeTeam) && !isPlaceholderTeamSlug(g.awayTeam)
  )
  const completedRegular = regularGames.filter(isCompletedRealGame)
  const baselineGames = completedRegular.length > 0 ? completedRegular : games.filter(isCompletedRealGame)

  interface TeamTotals {
    gp: number
    gf: number
    ga: number
    gfOpen: number
    gaOpen: number
  }
  const totals = new Map<string, TeamTotals>()
  const ensureTeam = (slug: string): TeamTotals => {
    let entry = totals.get(slug)
    if (!entry) {
      entry = { gp: 0, gf: 0, ga: 0, gfOpen: 0, gaOpen: 0 }
      totals.set(slug, entry)
    }
    return entry
  }

  for (const game of baselineGames) {
    const homeScore = game.homeScore!
    const awayScore = game.awayScore!
    const home = ensureTeam(game.homeTeam)
    const away = ensureTeam(game.awayTeam)

    home.gp++
    home.gf += homeScore
    home.ga += awayScore
    away.gp++
    away.gf += awayScore
    away.ga += homeScore

    // Match playoff-odds: strip the shootout-deciding goal from PythagenPuck strength inputs.
    const soAdj = game.hasShootout && homeScore !== awayScore ? 1 : 0
    const homeOpen = homeScore - (soAdj && homeScore > awayScore ? 1 : 0)
    const awayOpen = awayScore - (soAdj && awayScore > homeScore ? 1 : 0)
    home.gfOpen += homeOpen
    home.gaOpen += awayOpen
    away.gfOpen += awayOpen
    away.gaOpen += homeOpen
  }

  const teamGoalAverages: Record<string, TeamGoalAverage> = {}
  const strengthBySlug = new Map<string, number>()

  for (const [slug, t] of totals.entries()) {
    if (t.gp <= 0) continue
    teamGoalAverages[slug] = {
      gp: t.gp,
      gfPerGame: round1(t.gf / t.gp),
      gaPerGame: round1(t.ga / t.gp),
    }
    strengthBySlug.set(slug, computeWeightedStrength(t.gfOpen, t.gaOpen, t.gp, calibration).strength)
  }

  // Compute league-average OT/SO extra-time normalization across regular-season pairings.
  const pairSlugs = [...new Set(regularGames.flatMap((g) => [g.awayTeam, g.homeTeam]))]
  const slugToIdx = new Map(pairSlugs.map((slug, idx) => [slug, idx]))
  const strengthsArr = pairSlugs.map((slug) => strengthBySlug.get(slug) ?? 0.5)
  const seasonPairs = regularGames.map(
    (g) => [slugToIdx.get(g.awayTeam)!, slugToIdx.get(g.homeTeam)!] as const
  )
  const extraNorm = computeExtraTimeNorm(seasonPairs, strengthsArr)

  const oddsForGame = (game: MatchupStatsGame): GameWinOdds | null => {
    if (game.status === "final" || game.isForfeit) return null
    if (isPlaceholderTeamSlug(game.homeTeam) || isPlaceholderTeamSlug(game.awayTeam)) return null
    if (game.homeTeam === game.awayTeam) return null

    const homeStrength = strengthBySlug.get(game.homeTeam) ?? 0.5
    const awayStrength = strengthBySlug.get(game.awayTeam) ?? 0.5
    const isRegular = (game.gameType ?? "regular") === "regular"
    const homeProb = isRegular
      ? computeRegularGameWinProb(homeStrength, awayStrength, calibration, extraNorm)
      : log5(homeStrength, awayStrength)

    return roundWinOdds(homeProb)
  }

  return { teamGoalAverages, oddsForGame }
}
