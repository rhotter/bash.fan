import { DEFAULT_FANTASY_CONFIG, type FantasyConfig } from "./config"
import { DAYS } from "./config-draft"

const roundPoints = (value: number) => Math.round(value * 100) / 100

/** Formats a scoring weight or point delta with an explicit sign when non-zero (e.g. "+10", "-3", "0"). */
export function formatPoints(value: number) {
  const rounded = roundPoints(value)
  if (rounded > 0) return `+${rounded}`
  return String(rounded)
}

/** Converts 24-hour `HH:MM` (e.g. `"08:00"`, `"12:00"`) into `"8:00 AM"` / `"12:00 PM"`. */
export function formatCloseClock(time: string) {
  if (!/^\d{1,2}:\d{2}$/.test(time)) return time
  const [hourText, minuteText] = time.split(":")
  const hour = Number(hourText)
  const minute = Number(minuteText)
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return time
  }
  const suffix = hour >= 12 ? "PM" : "AM"
  const twelve = hour % 12 === 0 ? 12 : hour % 12
  return `${twelve}:${String(minute).padStart(2, "0")} ${suffix}`
}

const ZONE_LABELS: Record<string, string> = {
  "America/Los_Angeles": "PT",
  "America/Denver": "MT",
  "America/Chicago": "CT",
  "America/New_York": "ET",
}

/** Short human label for an IANA time zone (e.g. `"America/Los_Angeles"` → `"PT"`). */
export function formatTimeZoneShort(timeZone: string) {
  if (ZONE_LABELS[timeZone]) return ZONE_LABELS[timeZone]
  try {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "shortGeneric" }).formatToParts(new Date())
    return parts.find((part) => part.type === "timeZoneName")?.value ?? timeZone
  } catch {
    return timeZone
  }
}

/** Human-readable recurring close schedule, e.g. `"Saturdays at 8:00 AM PT"`. */
export function formatCloseSchedule(lock: FantasyConfig["lock"]) {
  const day = DAYS[lock.dayOfWeek] ?? "Saturday"
  return `${day}s at ${formatCloseClock(lock.time)} ${formatTimeZoneShort(lock.timeZone)}`
}

const plural = (count: number, singular: string, pluralWord = `${singular}s`) =>
  `${count} ${count === 1 ? singular : pluralWord}`

/** Short summary of a Lineup's starter and Backup counts. */
export function formatLineupSummary(lineup: FantasyConfig["lineup"]) {
  const starters = [plural(lineup.skaters, "Skater"), ...(lineup.goalies > 0 ? [plural(lineup.goalies, "Goalie")] : [])]
  const backups = [
    ...(lineup.skaterBackups > 0 ? [plural(lineup.skaterBackups, "Skater Backup")] : []),
    ...(lineup.goalieBackups > 0 ? [plural(lineup.goalieBackups, "Goalie Backup")] : []),
  ]
  return backups.length > 0 ? `${starters.join(" + ")} (plus ${backups.join(" & ")})` : starters.join(" + ")
}

/** Short summary of per-Player season usage caps. */
export function formatUsageCapSummary(config: FantasyConfig) {
  const { usageCap, lineup } = config
  const skaterText = usageCap.skater === null ? "No skater cap" : plural(usageCap.skater, "skater use")
  if (lineup.goalies === 0) return usageCap.skater === null ? "No usage cap" : `${skaterText} per Player`
  const goalieText = usageCap.goalie === null ? "no goalie cap" : plural(usageCap.goalie, "goalie use")
  if (usageCap.skater === null && usageCap.goalie === null) return "No usage cap"
  return `${skaterText}, ${goalieText}`
}

const GAME_TYPE_LABELS: Record<string, string> = {
  regular: "Regular season",
  playoff: "Playoff",
  championship: "Championship",
  exhibition: "Exhibition",
  tryout: "Tryout",
}

/** Readable list of which game types count for a contest. */
export function formatGameTypesSummary(gameTypes: string[]) {
  const labels = gameTypes.map((type) => GAME_TYPE_LABELS[type] ?? type)
  if (labels.length === 0) return "Regular season"
  if (labels.length === 1) return labels[0]
  return `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`
}

export interface WorkedStatLine {
  stat: string
  countLabel: string
  unitWeight: number
  points: number
  note?: string
}

export interface WorkedFantasyExample {
  role: "Skater" | "Goalie"
  headline: string
  summary: string
  lines: WorkedStatLine[]
  total: number
}

/** Realistic BASH skater game line scored dynamically with the contest's live skater weights. */
export function buildSkaterWorkedExample(weights: FantasyConfig["weights"]["skater"]): WorkedFantasyExample {
  const lines: WorkedStatLine[] = [
    { stat: "Goals (G)", countLabel: "2", unitWeight: weights.goal, points: roundPoints(2 * weights.goal) },
    {
      stat: "Power-Play Goals (PPG)",
      countLabel: "1",
      unitWeight: weights.ppg,
      points: roundPoints(1 * weights.ppg),
      note: weights.ppg !== 0 ? "Counted on top of the goal" : undefined,
    },
    { stat: "Assists (A)", countLabel: "1", unitWeight: weights.assist, points: roundPoints(1 * weights.assist) },
    { stat: "Penalty Minutes (PIM)", countLabel: "2 min", unitWeight: weights.pim, points: roundPoints(2 * weights.pim) },
  ]
  const total = roundPoints(lines.reduce((sum, line) => sum + line.points, 0))
  return {
    role: "Skater",
    headline: "2 G (1 PPG), 1 A, 2 PIM",
    summary:
      weights.ppg > 0
        ? "One of the two goals was scored on the power play, so it earns both the goal points and the PPG bonus."
        : "Each stat line is multiplied by its contest weight and summed to two decimal places.",
    lines,
    total,
  }
}

/** Realistic BASH goalie game line scored dynamically with the contest's live goalie weights. */
export function buildGoalieWorkedExample(weights: FantasyConfig["weights"]["goalie"]): WorkedFantasyExample {
  const lines: WorkedStatLine[] = [
    { stat: "Saves (SV)", countLabel: "22", unitWeight: weights.save, points: roundPoints(22 * weights.save) },
    { stat: "Goals Against (GA)", countLabel: "1", unitWeight: weights.goalAgainst, points: roundPoints(1 * weights.goalAgainst) },
    { stat: "Win (W)", countLabel: "1", unitWeight: weights.win, points: roundPoints(1 * weights.win) },
  ]
  const total = roundPoints(lines.reduce((sum, line) => sum + line.points, 0))
  return {
    role: "Goalie",
    headline: "22 SV, 1 GA, Win",
    summary:
      weights.shutout > 0
        ? "Goalie slots score only goalie stats. A shutout (0 GA) avoids any goal-against deduction and adds the shutout points on top of saves (and the win, if earned)."
        : "Goalie slots score only goalie stats. Each stat line is multiplied by its contest weight and summed.",
    lines,
    total,
  }
}

export interface PickemExampleGame {
  matchup: string
  actualAway: number
  actualHome: number
  managerA: { away: number; home: number; correct: boolean; error: number } | null
  managerB: { away: number; home: number; correct: boolean; error: number } | null
}

/**
 * Deterministic 3-game Pick'em tiebreaker walkthrough grounded in `lib/fantasy/pickem.ts`:
 * - Primary rank: correct winners (`Math.sign(predHome - predAway) === Math.sign(actualHome - actualAway)`)
 * - Tiebreaker: lowest total goal error (`|predAway - actualAway| + |predHome - actualHome|`)
 * - Skipped games add 0 correct and 0 goal error.
 */
export const PICKEM_WORKED_EXAMPLE = {
  managerAName: "Puck Norris",
  managerBName: "Ice Breakers",
  games: [
    {
      matchup: "Yetis @ Seals",
      actualAway: 2,
      actualHome: 4,
      // Predicted 3-5 -> right winner (Seals), |3-2| + |5-4| = 2
      managerA: { away: 3, home: 5, correct: true, error: 2 },
      // Predicted 1-6 -> right winner (Seals), |1-2| + |6-4| = 3
      managerB: { away: 1, home: 6, correct: true, error: 3 },
    },
    {
      matchup: "Otters @ Owls",
      actualAway: 5,
      actualHome: 3,
      // Predicted 4-2 -> right winner (Otters), |4-5| + |2-3| = 2
      managerA: { away: 4, home: 2, correct: true, error: 2 },
      // Predicted 6-2 -> right winner (Otters), |6-5| + |2-3| = 2
      managerB: { away: 6, home: 2, correct: true, error: 2 },
    },
    {
      matchup: "Foxes @ Bears",
      actualAway: 3,
      actualHome: 4,
      // Skipped -> 0 correct, 0 goals off
      managerA: null,
      // Predicted 5-2 -> wrong winner, |5-3| + |2-4| = 4
      managerB: { away: 5, home: 2, correct: false, error: 4 },
    },
  ] satisfies PickemExampleGame[],
  managerATotal: { correct: 2, goalError: 4 },
  managerBTotal: { correct: 2, goalError: 9 },
}

export type FaqCategory = "fantasy" | "pickem" | "general"

export interface FantasyFaqItem {
  id: string
  category: FaqCategory
  question: string
  answer: string
}

/** Builds config-accurate FAQ answers without using the word "lock" or "deadline". */
export function buildFantasyFaq(config: FantasyConfig = DEFAULT_FANTASY_CONFIG): FantasyFaqItem[] {
  const closeSchedule = formatCloseSchedule(config.lock)
  const hasSkaterBackups = config.lineup.skaterBackups > 0
  const hasGoalieBackups = config.lineup.goalieBackups > 0
  const hasBackups = hasSkaterBackups || hasGoalieBackups
  const hasGoalies = config.lineup.goalies > 0
  const backupKindCopy =
    hasSkaterBackups && hasGoalieBackups
      ? "Backups are position-specific: a Skater Backup covers an absent Skater starter, and a Goalie Backup covers an absent Goalie starter (one absent starter per Backup)."
      : hasSkaterBackups
        ? "A Skater Backup covers an absent Skater starter (one absent starter per Backup)."
        : "A Goalie Backup covers an absent Goalie starter (one absent starter per Backup)."

  const items: FantasyFaqItem[] = [
    {
      id: "edit-before-close",
      category: "general",
      question: "Can I change my Lineup or Predictions after saving?",
      answer: `Yes. You can update your Lineup and Predictions as many times as you want until the Week closes (${closeSchedule}). You can also pick ahead for future Weeks that already have games on the schedule.`,
    },
    {
      id: "how-to-sign-in",
      category: "general",
      question: "Do I need an account or password? What if I lose my Manager Link?",
      answer:
        "No account, password, or email is needed. When you join, you get a private Manager Link — bookmark it so you can return each Week. Your Team Name is public, while your real name is visible only to admins. If you lose your link, ask an admin to reissue it; the old link stops working right away.",
    },
    {
      id: "when-picks-public",
      category: "general",
      question: "When can other Managers see my picks?",
      answer:
        "Your Lineup and Predictions stay private until the Week closes. Once the Week closes, every Manager's submitted Lineup and Predictions appear in the public standings and on their Manager page.",
    },
    {
      id: "provisional-badge",
      category: "general",
      question: "Why does a Week say Provisional?",
      answer:
        "Provisional means at least one counting game in that Week hasn't finished scoring yet. Fantasy waits for each game's full boxscore, while Pick'em only waits for the final score. Standings update automatically as remaining games and any stat corrections come in.",
    },
    {
      id: "forfeits",
      category: "general",
      question: "What happens if a game is a forfeit?",
      answer:
        "Forfeited games are voided for both Fantasy and Pick'em. They award no Fantasy points, charge no usage cap uses, and don't add to your Pick'em correct winners or goal error.",
    },
    ...(hasBackups
      ? [
          {
            id: "backup-activation",
            category: "fantasy" as const,
            question: "When does a Backup step in, and do unused Backups cost a use?",
            answer: `${backupKindCopy} Backups wait until every non-forfeit game in the Week is scored. If your starters all play, your Backup scores 0, costs 0 uses, and stays hidden in the public standings.`,
          },
        ]
      : []),
    {
      id: "usage-cap-multi-game",
      category: "fantasy",
      question: "How do usage caps work with doubleheaders, absences, and future Weeks?",
      answer:
        config.usageCap.skater === null && (!hasGoalies || config.usageCap.goalie === null)
          ? "This contest has no per-Player usage cap, so you can select the same rostered Player as often as you'd like."
          : `Usage caps are tracked separately for skater slots (${config.usageCap.skater === null ? "unlimited" : plural(config.usageCap.skater, "use")})${hasGoalies ? ` and goalie slots (${config.usageCap.goalie === null ? "unlimited" : plural(config.usageCap.goalie, "use")})` : ""}. A Player costs only 1 use for a Week they play in (including zero-stat games) — even if they play multiple games that Week. Absent starters cost 0 uses. While a closed Week is waiting on a boxscore — or when you pick a starter for a future Week — that starter holds 1 use so you can't over-book; if they turn out absent, the use is returned automatically.${hasBackups ? " Backups never hold a use ahead of time." : ""}`,
    },
    {
      id: "slot-stats-and-subs",
      category: "fantasy",
      question: "What if a Player subs for another team or plays the other position?",
      answer: `${
        hasGoalies
          ? "Each slot only scores stats for that slot's position (Skater slots read skater stats; Goalie slots read goalie stats). If a Player only plays the other position that Week, they count as absent for your slot."
          : "Skater slots only read skater stats — if a Player only plays in goal that Week, they count as absent for your slot."
      } Sub appearances score 0 and don't count as attendance — so they don't cost a use${hasBackups ? " and a Backup can step in" : ""}.`,
    },
    {
      id: "byes-and-trades",
      category: "fantasy",
      question: "What happens on a Bye Week or after a mid-season trade?",
      answer: `Players whose team has a Bye that Week can't be selected${hasBackups ? " (even as a Backup)" : ""}. If a Player is traded mid-season, your selection follows the Player across their season teams — they're only on a Bye if none of their teams play that Week.`,
    },
    {
      id: "pickem-exact-score",
      category: "pickem",
      question: "Do exact scores earn bonus points in Pick'em?",
      answer:
        "No. Pick'em ranks Managers strictly by total correct winners first. Predicted scores only break ties between Managers with the same number of correct winners — fewer total goals off ranks higher.",
    },
    {
      id: "pickem-ties-ot",
      category: "pickem",
      question: "Why can't I predict a tie? How do overtime and shootout games count?",
      answer:
        "Every BASH game finishes with a winner, so tied score Predictions aren't allowed. Overtime and shootout games are judged on the official final score, including the winning goal.",
    },
    {
      id: "pickem-skip-games",
      category: "pickem",
      question: "What happens if I skip a Pick'em game or only play one of the two games?",
      answer:
        "Fantasy and Pick'em are completely separate standings and save independently. In Pick'em, leaving both score boxes blank skips that game with no goal-error penalty — you simply can't earn a correct winner for it.",
    },
  ]

  return items
}

export type HowToGame = "fantasy" | "pickem"

/** Builds the canonical URL for either the Fantasy or Pick'em standalone How-To page. */
export function fantasyHowToHref({ game = "fantasy", contest }: { game?: HowToGame; contest?: string } = {}) {
  const path = game === "pickem" ? "/fantasy/pickem/how-to" : "/fantasy/how-to"
  if (!contest) return path
  const query = new URLSearchParams({ contest })
  return `${path}?${query.toString()}`
}
