import { CalendarClock, Check, ChevronRight, ShieldCheck, Trophy, Users } from "lucide-react"
import { useId } from "react"
import { IntentLink } from "@/components/intent-link"
import { DEFAULT_FANTASY_CONFIG, type FantasyConfig } from "@/lib/fantasy/config"
import { GOALIE_WEIGHTS, SKATER_WEIGHTS } from "@/lib/fantasy/config-draft"
import {
  buildFantasyFaq,
  buildGoalieWorkedExample,
  buildSkaterWorkedExample,
  formatCloseSchedule,
  formatGameTypesSummary,
  formatLineupSummary,
  formatPoints,
  formatUsageCapSummary,
  PICKEM_WORKED_EXAMPLE,
  type FaqCategory,
  type WorkedFantasyExample,
} from "@/lib/fantasy/how-to"
import { MAX_PREDICTED_SCORE } from "@/lib/fantasy/pickem"
import { cn } from "@/lib/utils"

/** RunYourPool / Splash-style quick-glance summary cards showing the live contest settings at the top. */
export function AtAGlanceStrip({ config = DEFAULT_FANTASY_CONFIG }: { config?: FantasyConfig }) {
  const items = [
    {
      icon: Users,
      label: "Weekly Lineup",
      value: formatLineupSummary(config.lineup),
    },
    {
      icon: CalendarClock,
      label: "Weekly close",
      value: formatCloseSchedule(config.lock),
    },
    {
      icon: Trophy,
      label: "Usage cap",
      value: formatUsageCapSummary(config),
    },
    {
      icon: ShieldCheck,
      label: "Pick'em & entry",
      value: "Winners first, goal error breaks ties · Free",
    },
  ]

  return (
    <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
      {items.map(({ icon: Icon, label, value }) => (
        <div key={label} className="rounded-xl border border-border bg-card p-3.5">
          <dt className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Icon aria-hidden className="size-3.5 shrink-0" />
            <span>{label}</span>
          </dt>
          <dd className="mt-1 text-sm font-semibold text-foreground">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Numbered 3-step weekly loop inspired by RunYourPool's onboarding flow. */
export function WeeklyLoopSteps({ config = DEFAULT_FANTASY_CONFIG }: { config?: FantasyConfig }) {
  const closeSchedule = formatCloseSchedule(config.lock)
  const steps = [
    {
      step: "1",
      title: "Join once and save your Manager Link",
      body: "Pick a public Team Name and enter your name for league admins. No password or email needed — bookmark the private Manager Link you receive right after joining.",
    },
    {
      step: "2",
      title: "Set your Lineup & Predictions each Week",
      body: `Choose your weekly Fantasy Lineup and optional Pick'em score Predictions from your Manager Link. Edit freely or pick ahead for upcoming Weeks until ${closeSchedule}.`,
    },
    {
      step: "3",
      title: "Follow weekly and season standings",
      body: "Once the Week closes, everyone's picks become public and standings update automatically as games finish and boxscores are entered. Play either game or both.",
    },
  ]

  return (
    <section aria-labelledby="weekly-loop-heading" className="space-y-3">
      <h2 id="weekly-loop-heading" className="text-lg font-semibold tracking-tight text-foreground">
        How each Week works
      </h2>
      <ol className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {steps.map(({ step, title, body }) => (
          <li key={step} className="rounded-xl border border-border bg-card p-4">
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden
                className="flex size-6 shrink-0 items-center justify-center rounded-full border border-border bg-muted text-xs font-bold text-foreground tabular-nums"
              >
                {step}
              </span>
              <h3 className="text-sm font-semibold text-foreground">{title}</h3>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
          </li>
        ))}
      </ol>
    </section>
  )
}

const SKATER_STAT_META: Record<keyof FantasyConfig["weights"]["skater"], { abbr: string; label: string; note?: string }> = {
  goal: { abbr: "G", label: "Goal" },
  assist: { abbr: "A", label: "Assist" },
  ppg: { abbr: "PPG", label: "Power-Play Goal", note: "Added on top of the goal" },
  shg: { abbr: "SHG", label: "Short-Handed Goal", note: "Added on top of the goal" },
  pim: { abbr: "PIM", label: "Penalty Minute", note: "Per minute" },
}

const GOALIE_STAT_META: Record<keyof FantasyConfig["weights"]["goalie"], { abbr: string; label: string; note?: string }> = {
  save: { abbr: "SV", label: "Save" },
  goalAgainst: { abbr: "GA", label: "Goal Against" },
  win: { abbr: "W", label: "Win" },
  shutout: { abbr: "SO", label: "Shutout", note: "Added on top of saves (and win, if earned)" },
}

function WorkedExampleCard({ example }: { example: WorkedFantasyExample }) {
  return (
    <div className="rounded-xl border border-border bg-muted/40 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-xs font-semibold text-muted-foreground">Worked {example.role} example</p>
        <p className="text-xs font-medium text-foreground tabular-nums">{example.headline}</p>
      </div>
      <table className="mt-2.5 w-full text-xs tabular-nums">
        <thead>
          <tr className="border-b border-border text-muted-foreground">
            <th scope="col" className="pb-1.5 text-left font-medium">Stat</th>
            <th scope="col" className="pb-1.5 text-right font-medium">Line</th>
            <th scope="col" className="pb-1.5 text-right font-medium">Pts</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/70">
          {example.lines.map((line) => (
            <tr key={line.stat}>
              <th scope="row" className="py-1.5 text-left font-normal text-foreground">
                <span>{line.stat}</span>
                {line.note && <span className="block text-[11px] text-muted-foreground">{line.note}</span>}
              </th>
              <td className="py-1.5 text-right whitespace-nowrap text-muted-foreground">
                {line.countLabel} × {formatPoints(line.unitWeight)}
              </td>
              <td className="py-1.5 text-right whitespace-nowrap font-semibold text-foreground">{formatPoints(line.points)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-foreground/20">
            <th scope="row" colSpan={2} className="pt-2 text-left font-semibold text-foreground">
              Total Fantasy points
            </th>
            <td className="pt-2 text-right text-sm font-bold text-foreground">{example.total}</td>
          </tr>
        </tfoot>
      </table>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{example.summary}</p>
    </div>
  )
}

/** Complete Fantasy Lineup rules: slots, live scoring tables, worked examples, usage caps, Backups, Byes & Subs. */
export function FantasyRulesSection({
  config = DEFAULT_FANTASY_CONFIG,
  compact = false,
}: {
  config?: FantasyConfig
  /** Compact density for the in-context Sheet overlay. */
  compact?: boolean
}) {
  const hasGoalies = config.lineup.goalies > 0
  const hasSkaterBackups = config.lineup.skaterBackups > 0
  const hasGoalieBackups = config.lineup.goalieBackups > 0
  const hasBackups = hasSkaterBackups || hasGoalieBackups
  const skaterExample = buildSkaterWorkedExample(config.weights.skater)
  const goalieExample = hasGoalies ? buildGoalieWorkedExample(config.weights.goalie) : null

  const backupKindDescription =
    hasSkaterBackups && hasGoalieBackups
      ? "Skater Backups only cover absent Skaters and Goalie Backups only cover absent Goalies (one absent starter per Backup)."
      : hasSkaterBackups
        ? "Skater Backups cover absent Skaters (one absent starter per Backup)."
        : "Goalie Backups cover absent Goalies (one absent starter per Backup)."

  const slotCards = [
    {
      title: `${config.lineup.skaters === 1 ? "Skater" : "Skaters"} (${config.lineup.skaters} required)`,
      body: "Pick any rostered Players on teams playing this Week — no per-team limit. Skater slots score only skater stats (G, A, PPG, SHG, PIM).",
    },
    ...(hasGoalies
      ? [
          {
            title: `${config.lineup.goalies === 1 ? "Goalie" : "Goalies"} (${config.lineup.goalies} required)`,
            body: 'Defaults to Players who have appeared in goal this season, with a toggle to show every rostered Player. Goalie slots score only goalie stats (SV, GA, W, SO).',
          },
        ]
      : []),
    ...(hasBackups
      ? [
          {
            title: `Optional Backups (${[
              config.lineup.skaterBackups > 0 ? `${config.lineup.skaterBackups} Skater` : null,
              config.lineup.goalieBackups > 0 ? `${config.lineup.goalieBackups} Goalie` : null,
            ]
              .filter(Boolean)
              .join(", ")})`,
            body: "Insurance for BASH attendance. A Backup only steps in if a starter of the same position misses the Week — and unused Backups never cost a use.",
          },
        ]
      : []),
  ]

  return (
    <div className={cn("space-y-6", compact && "space-y-5")}>
      {/* 1. Lineup structure */}
      <section className="space-y-3">
        <div className="space-y-1">
          <h3 className={cn("font-semibold tracking-tight text-foreground", compact ? "text-base" : "text-lg")}>
            Building your weekly Lineup
          </h3>
          <p className="text-sm text-muted-foreground">
            Pick a fresh Lineup each Week from {formatGameTypesSummary(config.gameTypes).toLowerCase()} games — no draft required, and no cap on Players from the same team. Each Player can appear only once in a Lineup.
          </p>
        </div>
        <div className={cn("grid grid-cols-1 gap-2.5", !compact && slotCards.length === 3 && "md:grid-cols-3", !compact && slotCards.length === 2 && "sm:grid-cols-2")}>
          {slotCards.map((slot) => (
            <div key={slot.title} className="rounded-xl border border-border bg-card p-3.5">
              <p className="text-sm font-semibold text-foreground">{slot.title}</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{slot.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* 2. Scoring tables */}
      <section className="space-y-3">
        <div className="space-y-1">
          <h3 className={cn("font-semibold tracking-tight text-foreground", compact ? "text-base" : "text-lg")}>
            Scoring breakdown
          </h3>
          <p className="text-sm text-muted-foreground">
            Each slot counts only stats recorded in that position. A Player who plays multiple games in the same Week earns points from all of their non-Sub games that Week.
          </p>
        </div>

        <div className={cn("grid grid-cols-1 gap-3", !compact && hasGoalies && "md:grid-cols-2")}>
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-sm font-semibold text-foreground">Skater slots</p>
            <table className="mt-2 w-full text-sm tabular-nums">
              <thead>
                <tr className="border-b border-border text-xs text-muted-foreground">
                  <th scope="col" className="pb-1.5 text-left font-medium">Stat</th>
                  <th scope="col" className="pb-1.5 text-right font-medium">Points</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {SKATER_WEIGHTS.map(([key]) => {
                  const meta = SKATER_STAT_META[key]
                  return (
                    <tr key={key}>
                      <th scope="row" className="py-2 text-left font-normal text-foreground">
                        <span className="font-medium">{meta.label}</span>{" "}
                        <span className="text-xs text-muted-foreground">({meta.abbr})</span>
                        {meta.note && <span className="block text-xs text-muted-foreground">{meta.note}</span>}
                      </th>
                      <td className="py-2 text-right font-semibold text-foreground">
                        {formatPoints(config.weights.skater[key])}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {hasGoalies && (
            <div className="rounded-xl border border-border bg-card p-4">
              <p className="text-sm font-semibold text-foreground">Goalie slots</p>
              <table className="mt-2 w-full text-sm tabular-nums">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th scope="col" className="pb-1.5 text-left font-medium">Stat</th>
                    <th scope="col" className="pb-1.5 text-right font-medium">Points</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {GOALIE_WEIGHTS.map(([key]) => {
                    const meta = GOALIE_STAT_META[key]
                    return (
                      <tr key={key}>
                        <th scope="row" className="py-2 text-left font-normal text-foreground">
                          <span className="font-medium">{meta.label}</span>{" "}
                          <span className="text-xs text-muted-foreground">({meta.abbr})</span>
                          {meta.note && <span className="block text-xs text-muted-foreground">{meta.note}</span>}
                        </th>
                        <td className="py-2 text-right font-semibold text-foreground">
                          {formatPoints(config.weights.goalie[key])}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Worked scoring examples */}
        <div className={cn("grid grid-cols-1 gap-3", !compact && goalieExample && "md:grid-cols-2")}>
          <WorkedExampleCard example={skaterExample} />
          {goalieExample && <WorkedExampleCard example={goalieExample} />}
        </div>
      </section>

      {/* 3. Usage caps, Backups, Attendance & Edge Cases */}
      <section className="space-y-3">
        <h3 className={cn("font-semibold tracking-tight text-foreground", compact ? "text-base" : "text-lg")}>
          {hasBackups ? "Usage caps, Backups & BASH attendance rules" : "Usage caps & BASH attendance rules"}
        </h3>
        <div className={cn("grid grid-cols-1 gap-3", !compact && "md:grid-cols-2")}>
          <div className="rounded-xl border border-border bg-card p-4 space-y-2">
            <p className="text-sm font-semibold text-foreground">Season usage caps</p>
            <ul className="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
              <li>
                <span className="font-medium text-foreground">
                  {hasGoalies ? "Separate counters by position:" : "Per-Player limit:"}
                </span>{" "}
                {config.usageCap.skater === null
                  ? "No cap on skater slots."
                  : `Up to ${config.usageCap.skater} skater ${config.usageCap.skater === 1 ? "use" : "uses"} per Player per contest.`}
                {hasGoalies &&
                  (config.usageCap.goalie === null
                    ? " No cap on goalie slots."
                    : ` Up to ${config.usageCap.goalie} goalie ${config.usageCap.goalie === 1 ? "use" : "uses"} per Player per contest.`)}
              </li>
              <li>
                <span className="font-medium text-foreground">1 use per Week played:</span> A Player costs only 1 use for a Week they play in (including zero-stat games) — even if they play multiple games that Week.
              </li>
              <li>
                <span className="font-medium text-foreground">Held uses &amp; automatic refunds:</span> Starters in pending closed Weeks or future Weeks you picked ahead hold 1 use at save time so you can&apos;t over-book. If a starter ends up absent, that use returns automatically.
              </li>
              {hasGoalies && (
                <li>
                  <span className="font-medium text-foreground">Optional Goalie exception:</span> If every default goalie is out of goalie uses or on a Bye, the Goalie slot becomes optional for that Week.
                </li>
              )}
            </ul>
          </div>

          <div className="rounded-xl border border-border bg-card p-4 space-y-2">
            <p className="text-sm font-semibold text-foreground">
              {hasBackups ? "Backups, Subs & Bye Weeks" : "Subs & Bye Weeks"}
            </p>
            <ul className="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
              {hasBackups && (
                <li>
                  <span className="font-medium text-foreground">Position-specific Backups:</span> {backupKindDescription} Backups wait until every non-forfeit game in the Week is scored, cost 0 uses if unused, and stay hidden in public standings unless they come in.
                </li>
              )}
              <li>
                <span className="font-medium text-foreground">Attendance &amp; zero-stat games:</span> Dressing for your own team in that slot&apos;s position counts as played even with zero stats. Playing only the other position counts as absent for that slot.
              </li>
              <li>
                <span className="font-medium text-foreground">Sub appearances don&apos;t count:</span> Games played as a Sub score 0 and don&apos;t count as attendance — no use is charged{hasBackups ? " and a Backup can step in" : ""}.
              </li>
              <li>
                <span className="font-medium text-foreground">Bye Weeks &amp; trades:</span> Players on a Bye can&apos;t be selected{hasBackups ? " (even as a Backup)" : ""}. Traded Players follow their games across their season teams.
              </li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  )
}

/** Complete Pick'em rules: score Predictions, winners-first standings, goal-error tiebreaker, worked example & matchup aids. */
export function PickemRulesSection({
  config = DEFAULT_FANTASY_CONFIG,
  compact = false,
  openLinksInNewTab = false,
}: {
  config?: FantasyConfig
  /** Compact density for the in-context Sheet overlay. */
  compact?: boolean
  /** Open internal links (such as Playoff Odds) in a new tab so unsaved form state isn't lost. */
  openLinksInNewTab?: boolean
}) {
  const closeSchedule = formatCloseSchedule(config.lock)

  const pillars = [
    {
      title: "Pick every winner with a final score",
      body: `Enter whole-number scores (0–${MAX_PREDICTED_SCORE}) for each game. Tied scores aren't allowed because every BASH game ends with a winner (including OT/shootout).`,
    },
    {
      title: "Winners decide the standings",
      body: "You earn 1 correct pick for every winning team you call right. Exact scores do not award bonus points — they only break ties.",
    },
    {
      title: "Lowest total goal error breaks ties",
      body: "When Managers have the same number of correct winners, whoever is closer to the actual scores across the games they predicted ranks higher.",
    },
  ]

  return (
    <div className={cn("space-y-6", compact && "space-y-5")}>
      {/* 1. Core Pick'em mechanics */}
      <section className="space-y-3">
        <div className="space-y-1">
          <h3 className={cn("font-semibold tracking-tight text-foreground", compact ? "text-base" : "text-lg")}>
            How Pick&apos;em works
          </h3>
          <p className="text-sm text-muted-foreground">
            Pick&apos;em runs alongside Fantasy with its own separate weekly and season standings. Predictions save independently from your Lineup and close together {closeSchedule}.
          </p>
        </div>

        <div className={cn("grid grid-cols-1 gap-2.5", !compact && "md:grid-cols-3")}>
          {pillars.map((pillar) => (
            <div key={pillar.title} className="rounded-xl border border-border bg-card p-3.5">
              <p className="text-sm font-semibold text-foreground">{pillar.title}</p>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{pillar.body}</p>
            </div>
          ))}
        </div>

        <div className="rounded-xl border border-border bg-muted/40 p-3.5 text-sm">
          <p className="font-semibold text-foreground">Goal error tiebreaker formula</p>
          <p className="mt-1 font-mono text-xs text-foreground">
            Goal error per game = |Predicted Away − Final Away| + |Predicted Home − Final Home|
          </p>
          <p className="mt-1.5 text-xs text-muted-foreground">
            Example: if you predict <span className="font-medium text-foreground">5–3</span> and the final is{" "}
            <span className="font-medium text-foreground">4–2</span>, you picked the right winner and are{" "}
            <span className="font-medium text-foreground">2 goals off</span> (|5−4| + |3−2|). Lower total goal error wins ties.
          </p>
        </div>
      </section>

      {/* 2. Worked 3-game tiebreaker walkthrough */}
      <section className="space-y-2.5">
        <div className="space-y-1">
          <h3 className={cn("font-semibold tracking-tight text-foreground", compact ? "text-base" : "text-lg")}>
            Worked Pick&apos;em tiebreaker example
          </h3>
          <p className="text-sm text-muted-foreground">
            Both Managers below picked <span className="font-medium text-foreground">2 correct winners</span>.{" "}
            {PICKEM_WORKED_EXAMPLE.managerAName} wins the tiebreaker with fewer total goals off — notice also how skipping Game 3 adds 0 to goal error.
          </p>
        </div>

        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[23rem] text-xs tabular-nums">
            <thead>
              <tr className="border-b border-border bg-muted/40 text-muted-foreground">
                <th scope="col" className="px-2.5 py-2 text-left font-medium sm:px-3">Game &amp; Final</th>
                <th scope="col" className="px-2.5 py-2 text-left font-medium sm:px-3">{PICKEM_WORKED_EXAMPLE.managerAName}</th>
                <th scope="col" className="px-2.5 py-2 text-left font-medium sm:px-3">{PICKEM_WORKED_EXAMPLE.managerBName}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {PICKEM_WORKED_EXAMPLE.games.map((game) => (
                <tr key={game.matchup}>
                  <th scope="row" className="px-2.5 py-2.5 text-left font-normal text-foreground sm:px-3">
                    <span className="block font-medium">{game.matchup}</span>
                    <span className="text-muted-foreground">
                      Final {game.actualAway}–{game.actualHome}
                    </span>
                  </th>
                  <td className="px-2.5 py-2.5 sm:px-3">
                    {game.managerA ? (
                      <div className="space-y-0.5">
                        <span className="inline-flex items-center gap-1 font-medium text-foreground">
                          {game.managerA.away}–{game.managerA.home}
                          {game.managerA.correct && <Check aria-label="Correct winner" className="size-3.5 text-foreground" />}
                        </span>
                        <span className="block text-muted-foreground">{game.managerA.error} goals off</span>
                      </div>
                    ) : (
                      <div className="space-y-0.5 text-muted-foreground">
                        <span className="block font-medium">Skipped</span>
                        <span className="block">0 goals off</span>
                      </div>
                    )}
                  </td>
                  <td className="px-2.5 py-2.5 sm:px-3">
                    {game.managerB && (
                      <div className="space-y-0.5">
                        <span className="inline-flex items-center gap-1 font-medium text-foreground">
                          {game.managerB.away}–{game.managerB.home}
                          {game.managerB.correct && <Check aria-label="Correct winner" className="size-3.5 text-foreground" />}
                        </span>
                        <span className="block text-muted-foreground">
                          {game.managerB.correct ? `${game.managerB.error} goals off` : `Miss · ${game.managerB.error} goals off`}
                        </span>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-foreground/20 bg-muted/30">
                <th scope="row" className="px-2.5 py-2.5 text-left font-semibold text-foreground sm:px-3">
                  Week total
                </th>
                <td className="px-2.5 py-2.5 font-semibold text-foreground sm:px-3">
                  {PICKEM_WORKED_EXAMPLE.managerATotal.correct} correct · {PICKEM_WORKED_EXAMPLE.managerATotal.goalError} off{" "}
                  <span className="ml-1 inline-block rounded-full border border-border bg-card px-1.5 py-0.5 text-[11px] font-medium">
                    1st
                  </span>
                </td>
                <td className="px-2.5 py-2.5 text-muted-foreground sm:px-3">
                  <span className="font-semibold text-foreground">{PICKEM_WORKED_EXAMPLE.managerBTotal.correct} correct</span> ·{" "}
                  {PICKEM_WORKED_EXAMPLE.managerBTotal.goalError} off{" "}
                  <span className="ml-1 inline-block rounded-full border border-border bg-card px-1.5 py-0.5 text-[11px] font-medium">
                    2nd
                  </span>
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </section>

      {/* 3. Optional picks, Matchup Aids & Forfeits */}
      <section className="space-y-3">
        <h3 className={cn("font-semibold tracking-tight text-foreground", compact ? "text-base" : "text-lg")}>
          Skipping games, forfeits &amp; matchup aids
        </h3>
        <div className={cn("grid grid-cols-1 gap-3", !compact && "md:grid-cols-2")}>
          <div className="rounded-xl border border-border bg-card p-4 space-y-2">
            <p className="text-sm font-semibold text-foreground">Skipping games &amp; forfeits</p>
            <ul className="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
              <li>
                <span className="font-medium text-foreground">No penalty for skipping:</span> Leave both score boxes blank (or click <span className="font-medium text-foreground">Clear</span>) to skip any game. Goal error only sums games you actually predicted.
              </li>
              <li>
                <span className="font-medium text-foreground">OT &amp; shootout games:</span> Judged on the official final score, including the winning goal.
              </li>
              <li>
                <span className="font-medium text-foreground">Forfeits are voided:</span> A forfeited game counts for nobody — 0 correct and 0 goal error.
              </li>
              <li>
                <span className="font-medium text-foreground">Standings ties:</span> Managers tied on both correct winners and total goal error share a rank (e.g. 1, 2, 2, 4).
              </li>
            </ul>
          </div>

          <div className="rounded-xl border border-border bg-card p-4 space-y-2">
            <p className="text-sm font-semibold text-foreground">Matchup aids on the Pick&apos;em sheet</p>
            <ul className="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
              <li>
                <span className="font-medium text-foreground">GF/gm &amp; GA/gm averages:</span> Each team&apos;s season average goals for and goals against per completed non-forfeit game appear right under their name.
              </li>
              <li>
                <span className="font-medium text-foreground">Pre-game win odds:</span> Upcoming matchups display win probabilities from the same BASH Weighted model used on{" "}
                {openLinksInNewTab ? (
                  <a
                    href="/playoff-odds"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-foreground underline underline-offset-2"
                  >
                    Playoff Odds
                  </a>
                ) : (
                  <IntentLink href="/playoff-odds" className="font-medium text-foreground underline underline-offset-2">
                    Playoff Odds
                  </IntentLink>
                )}
                .
              </li>
              <li>
                <span className="font-medium text-foreground">Faster scoring updates:</span> Pick&apos;em only needs a game&apos;s final score to grade, so it doesn&apos;t have to wait for full boxscore entry.
              </li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  )
}

/** Shared schedule, closing cadence, standings & privacy details shown on standalone How-To pages. */
export function PrivacyAndScheduleSection({ config = DEFAULT_FANTASY_CONFIG }: { config?: FantasyConfig }) {
  const closeSchedule = formatCloseSchedule(config.lock)

  return (
    <section aria-labelledby="schedule-privacy-heading" className="space-y-3">
      <h2 id="schedule-privacy-heading" className="text-lg font-semibold tracking-tight text-foreground">
        Weekly schedule, standings &amp; privacy
      </h2>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="rounded-xl border border-border bg-card p-4 space-y-2">
          <p className="text-sm font-semibold text-foreground">Closing time &amp; picking ahead</p>
          <ul className="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
            <li>
              <span className="font-medium text-foreground">One weekly close:</span> Every Lineup and Prediction for a Week closes together on{" "}
              <span className="font-medium text-foreground">{closeSchedule}</span> (adjusting automatically for daylight saving).
            </li>
            <li>
              <span className="font-medium text-foreground">Pick ahead anytime:</span> Future Weeks that already have scheduled games are open right now in your Manager Link.
            </li>
            <li>
              <span className="font-medium text-foreground">No carry-over:</span> Missing a Week scores 0, and Managers can join in any open Week.
            </li>
            <li>
              <span className="font-medium text-foreground">Standard tie ranks:</span> Tied Managers share the same rank and skip the next (1, 2, 2, 4).
            </li>
          </ul>
        </div>

        <div className="rounded-xl border border-border bg-card p-4 space-y-2">
          <p className="text-sm font-semibold text-foreground">Manager Link &amp; privacy</p>
          <ul className="space-y-1.5 text-xs leading-relaxed text-muted-foreground">
            <li>
              <span className="font-medium text-foreground">Bragging rights only:</span> BASH Fantasy and Pick&apos;em are free — no fees, no prizes, no accounts.
            </li>
            <li>
              <span className="font-medium text-foreground">Keep your link private:</span> Anyone with your Manager Link can edit your Lineup and Predictions. If you lose it, ask an admin to reissue a new one.
            </li>
            <li>
              <span className="font-medium text-foreground">Real names stay private:</span> Only your Team Name appears on public standings and your public Manager page.
            </li>
            <li>
              <span className="font-medium text-foreground">Hidden until close:</span> Open and future Week picks never appear publicly until that Week closes.
            </li>
          </ul>
        </div>
      </div>
    </section>
  )
}

/**
 * Native HTML `<details>` FAQ accordion following modern web guidance:
 * - Non-exclusive (no shared `name` attribute) so players can compare multiple answers at once
 * - Closed content remains findable via browser Find-in-Page (`content-visibility: hidden`)
 * - Chevron sits immediately before the question text for easy vertical scanning
 * - No headings nested inside `<summary>` so screen readers expose clean button semantics
 */
export function FantasyFaqAccordion({
  config = DEFAULT_FANTASY_CONFIG,
  categories,
  heading = "Frequently asked questions",
  compact = false,
}: {
  config?: FantasyConfig
  /** Optional filter to show specific FAQ categories. Omit to show all. */
  categories?: FaqCategory[]
  heading?: string
  compact?: boolean
}) {
  const all = buildFantasyFaq(config)
  const items = categories
    ? categories.flatMap((category) => all.filter((item) => item.category === category))
    : all
  const headingId = useId()
  const Heading = compact ? "h3" : "h2"

  return (
    <section aria-labelledby={headingId} className="space-y-3">
      <Heading id={headingId} className={cn("font-semibold tracking-tight text-foreground", compact ? "text-base" : "text-lg")}>
        {heading}
      </Heading>
      <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
        {items.map((item) => (
          <details key={item.id} className="fantasy-faq-details group">
            <summary className="flex cursor-pointer list-none items-start gap-2 px-4 py-3 text-sm font-medium text-foreground hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
              <ChevronRight
                aria-hidden
                className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open:rotate-90"
              />
              <span>{item.question}</span>
            </summary>
            <div className="px-4 pb-3.5 pl-10 text-sm leading-relaxed text-muted-foreground">
              {item.answer}
            </div>
          </details>
        ))}
      </div>
    </section>
  )
}
