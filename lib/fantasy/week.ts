import { TZDate } from "@date-fns/tz"
import { addDays, format, getDay, set, subDays } from "date-fns"
import type { SeasonKind } from "@/lib/playoff-odds-types"
import { closingDayOnOrAfter, type FantasyConfig } from "./config"
import type { SeasonGame } from "./lineups"
import {
  computeMatchupStats,
  type GameWinOdds,
  type MatchupStats,
  type TeamGoalAverage,
} from "./matchup-stats"

export type { GameWinOdds, TeamGoalAverage } from "./matchup-stats"

type LockRule = FantasyConfig["lock"]

const GAME_TIME = /^(\d{1,2}):(\d{2})\s*([ap])?m?$/i

export interface FantasyWeek {
  /** The local date of the Week's Lock, `YYYY-MM-DD`. */
  id: string
  lockAt: Date
  nextLockAt: Date
}

/** The Week an instant falls in. A Week includes its Lock and excludes the next one. */
export function weekContaining(instant: Date, rule: LockRule): FantasyWeek {
  const [hours, minutes] = rule.time.split(":").map(Number)
  const local = new TZDate(instant, rule.timeZone)
  const daysSinceLockDay = (getDay(local) - rule.dayOfWeek + 7) % 7

  let lockAt = set(subDays(local, daysSinceLockDay), {
    hours,
    minutes,
    seconds: 0,
    milliseconds: 0,
  })
  if (lockAt > instant) lockAt = subDays(lockAt, 7)

  return {
    id: format(lockAt, "yyyy-MM-dd"),
    lockAt: new Date(lockAt.getTime()),
    // Adding days on a TZDate keeps the local time, so this stays right across DST.
    nextLockAt: new Date(addDays(lockAt, 7).getTime()),
  }
}

type RunRule = Pick<FantasyConfig, "lock" | "startsOn" | "endsOn">

/** The id of a run's first Week: set by its start date, or else the first to close after it was turned on. */
export function firstWeekId({ lock, startsOn }: Pick<RunRule, "lock" | "startsOn">, launchedAt: Date) {
  return startsOn === null ? openWeek(launchedAt, lock).id : closingDayOnOrAfter(startsOn, lock.dayOfWeek)
}

/**
 * With no start date the first Week depends on when the run was turned on, which the config alone
 * can't check. Returns the broken rule, or null.
 */
export function endsBeforeFirstWeek(rule: Pick<RunRule, "lock" | "startsOn" | "endsOn">, launchedAt: Date) {
  return rule.endsOn !== null && rule.endsOn < firstWeekId(rule, launchedAt)
    ? "endsOn: The run would end before its first Week"
    : null
}

/**
 * Whether a game belongs to one of the run's Weeks, going by its `scheduledStart`, so a game with no readable
 * time counts as starting at midday. Which game types a contest scores is decided when the games are read,
 * from the config's `gameTypes`.
 */
export function countsForGame(game: { date: string; time: string }, launchedAt: Date, rule: RunRule) {
  const week = gameWeekId(game, rule.lock)
  return week >= firstWeekId(rule, launchedAt) && (rule.endsOn === null || week <= rule.endsOn)
}

/**
 * - `upcoming`: its first Week isn't the next to close yet. People can already join and pick ahead.
 * - `active`: under way and taking picks.
 * - `final-week`: the last Week has closed to picks and is being played.
 * - `ended`: the last Week is over. Its scores can still come in.
 */
export type RunStatus = "upcoming" | "active" | "final-week" | "ended"

export function runStatus({ lock, startsOn, endsOn }: RunRule, now: Date): RunStatus {
  const open = openWeek(now, lock).id
  if (startsOn !== null && open < startsOn) return "upcoming"
  if (endsOn === null || open <= endsOn) return "active"
  return weekContaining(now, lock).id <= endsOn ? "final-week" : "ended"
}

/** Whether people can still join a run. */
export const takesRegistrations = (status: RunStatus) => status === "upcoming" || status === "active"

/** The Week taking Lineups now: the one whose Lock comes next. A Lock moves this on. */
export function openWeek(now: Date, rule: LockRule) {
  return weekContaining(weekContaining(now, rule).nextLockAt, rule)
}

/**
 * The Weeks a Manager can pick, soonest first: each of the run's Weeks that has games and hasn't locked.
 * A Week with no games, such as a holiday, isn't one, so the first may be later than the open Week.
 */
export function pickableWeeks(games: { date: string; time: string }[], launchedAt: Date, rule: RunRule, now: Date) {
  const open = openWeek(now, rule.lock).id
  const weeks = new Map<string, FantasyWeek>()
  for (const game of games) {
    if (!countsForGame(game, launchedAt, rule)) continue
    const week = weekContaining(scheduledStart(game, rule.lock), rule.lock)
    if (week.id >= open) weeks.set(week.id, week)
  }
  return [...weeks.values()].sort((a, b) => a.id.localeCompare(b.id))
}

const MONDAY = 1

/**
 * The Week a Manager's page opens on, out of those with games. The Week that just closed stays up through its
 * weekend, so its games can be followed. From Monday it's the soonest still open, or else the latest.
 */
export function defaultWeek<T extends { id: string }>(weeks: T[], now: Date, rule: LockRule): T | undefined {
  const closed = weekContaining(now, rule).id
  const dayAfter = format(addDays(new Date(`${closed}T12:00:00`), 1), "yyyy-MM-dd")
  const today = format(new TZDate(now, rule.timeZone), "yyyy-MM-dd")
  const thisWeekend = today < closingDayOnOrAfter(dayAfter, MONDAY) ? weeks.find(({ id }) => id === closed) : undefined
  const open = openWeek(now, rule).id
  return thisWeekend ?? weeks.find(({ id }) => id >= open) ?? weeks.at(-1)
}

/** The Week a game belongs to, from its scheduled start. */
export function gameWeekId(game: { date: string; time: string }, rule: LockRule) {
  return weekContaining(scheduledStart(game, rule), rule).id
}

// A game whose time can't be read (such as TBD) still belongs to its date. Midday is after the Lock,
// which the config keeps at or before 12:00.
export function scheduledStart(game: { date: string; time: string }, rule: LockRule) {
  const time = GAME_TIME.test(game.time.trim()) ? game.time : "12:00"
  return gameStartsAt(game.date, time, rule.timeZone)
}

/** The instant a game starts, from the `games` table's local date and a `H:MM[a|p][m]` or 24-hour time. Throws if the time is unreadable. */
export function gameStartsAt(date: string, time: string, timeZone: string) {
  const match = GAME_TIME.exec(time.trim())
  if (!match) throw new Error(`Unreadable game time: ${time}`)

  const clockHours = Number(match[1])
  const meridiem = match[3]?.toLowerCase()
  const hours =
    meridiem === undefined
      ? clockHours
      : (clockHours % 12) + (meridiem === "p" ? 12 : 0)

  const [year, month, day] = date.split("-").map(Number)
  return new Date(
    new TZDate(year, month - 1, day, hours, Number(match[2]), timeZone).getTime()
  )
}

export interface TeamRef {
  slug: string
  name: string
}

export interface WeekOverviewGame {
  id: string
  home: TeamRef
  away: TeamRef
  /** The day and time the game starts, such as "Sat 9:00a". */
  startLabel: string
  result: { homeScore: number; awayScore: number } | null
  /** Pre-game win probabilities (whole %, summing to 100). Omitted for final or TBD games. */
  odds?: GameWinOdds
}

export interface WeekOverview {
  weekId: string
  games: WeekOverviewGame[]
  /** Teams with no game this Week. Empty when the Week has no games. */
  byeTeams: TeamRef[]
  /** Per-team season GF/gm and GA/gm (keyed by team slug) for teams playing this Week with at least 1 final non-forfeit game. */
  teamGoalAverages?: Record<string, TeamGoalAverage>
}

interface Input {
  weekId: string
  games: SeasonGame[]
  teams: TeamRef[]
  config: FantasyConfig
  launchedAt: Date
  /** Optional games used for strength/goal-rate baselines (e.g. regular-season games during a playoff contest). */
  statsGames?: SeasonGame[]
  seasonType?: SeasonKind
  /** Precomputed matchup stats when building multiple weeks in one pass. */
  matchupStats?: MatchupStats
}

/** The shared Week view: its counting games, ordered by start. Plain data for the page cache. */
export function buildWeekOverview({
  weekId,
  games,
  teams,
  config,
  launchedAt,
  statsGames,
  seasonType,
  matchupStats,
}: Input): WeekOverview {
  const names = new Map(teams.map((team) => [team.slug, team]))
  const ref = (slug: string): TeamRef => names.get(slug) ?? { slug, name: slug }
  const stats = matchupStats ?? computeMatchupStats(statsGames ?? games, seasonType)

  const weekGames = games
    .filter((game) => countsForGame(game, launchedAt, config) && gameWeekId(game, config.lock) === weekId)
    .sort((a, b) => scheduledStart(a, config.lock).getTime() - scheduledStart(b, config.lock).getTime())
    .map((game): WeekOverviewGame => {
      const result =
        game.status === "final" && game.homeScore !== null && game.awayScore !== null
          ? { homeScore: game.homeScore, awayScore: game.awayScore }
          : null
      const odds = result === null ? stats.oddsForGame(game) : null
      return {
        id: game.id,
        home: ref(game.homeTeam),
        away: ref(game.awayTeam),
        startLabel: `${format(new Date(`${game.date}T12:00:00`), "EEE")} ${game.time}`,
        result,
        ...(odds ? { odds } : {}),
      }
    })
  const playing = new Set(weekGames.flatMap(({ home, away }) => [home.slug, away.slug]))
  const teamGoalAverages: Record<string, TeamGoalAverage> = {}
  for (const slug of playing) {
    const avg = stats.teamGoalAverages[slug]
    if (avg) teamGoalAverages[slug] = avg
  }
  return {
    weekId,
    games: weekGames,
    byeTeams: weekGames.length === 0 ? [] : teams.filter((team) => !playing.has(team.slug)),
    ...(Object.keys(teamGoalAverages).length > 0 ? { teamGoalAverages } : {}),
  }
}

// Week ids are calendar dates, so they're formatted without shifting through a time zone.
export const weekLabel = (weekId: string) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(
    new Date(`${weekId}T12:00:00Z`)
  )
