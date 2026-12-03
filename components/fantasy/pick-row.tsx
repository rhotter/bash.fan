import type { CSSProperties, MouseEvent, ReactNode } from "react"
import { IntentLink } from "@/components/intent-link"
import { TeamLogo } from "@/components/team-logo"
import { getTeamLogoColor } from "@/lib/team-logo-colors"
import type { GameWinOdds, TeamGoalAverage, TeamRef } from "@/lib/fantasy/week"
import { cn } from "@/lib/utils"

export type Side = "away" | "home"

/** Away first, matching the order of the score columns. */
export const SIDES: Side[] = ["away", "home"]

/** The side with the higher score, or none while the scores are incomplete or tied. */
export function pickedSide(awayScore: number, homeScore: number): Side | null {
  if (awayScore > homeScore) return "away"
  return homeScore > awayScore ? "home" : null
}

// A narrow list stacks each logo over its name. A wide one puts both beside the score, mirrored.
function PickTeam({
  side,
  team,
  picked,
  goalAverage,
}: {
  side: Side
  team: TeamRef
  picked: boolean
  goalAverage?: TeamGoalAverage
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col items-center gap-1 @min-[34rem]:gap-3",
        side === "away" ? "@min-[34rem]:flex-row-reverse" : "@min-[34rem]:flex-row"
      )}
    >
      <TeamLogo slug={team.slug} name={team.name} size={40} className="shrink-0" />
      <div
        className={cn(
          "flex min-w-0 flex-col items-center",
          side === "away" ? "@min-[34rem]:items-end" : "@min-[34rem]:items-start"
        )}
      >
        <span
          className={cn(
            "max-w-full min-w-0 border-b-4 pb-0.5 text-center text-xs break-words @min-[34rem]:text-sm",
            side === "away" ? "@min-[34rem]:text-right" : "@min-[34rem]:text-left",
            picked ? "border-(--pick-color) font-extrabold" : "border-transparent font-medium"
          )}
          style={{ "--pick-color": getTeamLogoColor(team.slug) } as CSSProperties}
        >
          {team.name}
        </span>
        {goalAverage && (
          <span
            className={cn(
              "mt-0.5 flex flex-col items-center text-[11px] leading-tight text-muted-foreground tabular-nums @min-[44rem]:flex-row @min-[44rem]:gap-x-1.5",
              side === "away"
                ? "@min-[34rem]:items-end @min-[44rem]:justify-end"
                : "@min-[34rem]:items-start @min-[44rem]:justify-start"
            )}
          >
            <span className="whitespace-nowrap">{goalAverage.gfPerGame.toFixed(1)} GF/gm</span>
            <span aria-hidden className="hidden @min-[44rem]:inline text-muted-foreground/50">
              ·
            </span>
            <span className="whitespace-nowrap">{goalAverage.gaPerGame.toFixed(1)} GA/gm</span>
          </span>
        )}
      </div>
    </div>
  )
}

function WinOddsBar({
  away,
  home,
  odds,
  onOddsClick,
}: {
  away: TeamRef
  home: TeamRef
  odds: GameWinOdds
  onOddsClick?: (event: MouseEvent) => void
}) {
  const awayFavored = odds.away > odds.home
  const homeFavored = odds.home > odds.away
  return (
    <div className="mt-2.5 flex @min-[34rem]:pl-[5.25rem]">
      <IntentLink
        href="/playoff-odds"
        onClick={onOddsClick}
        title="View Playoff Odds"
        className="group flex flex-1 items-center gap-2 rounded-sm text-[11px] tabular-nums transition-opacity hover:opacity-85 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="sr-only">
          Win odds: {away.name} {odds.away}%, {home.name} {odds.home}%
        </span>
        <span
          aria-hidden
          className={cn(
            "shrink-0 whitespace-nowrap group-hover:underline",
            awayFavored ? "font-semibold text-foreground" : "text-muted-foreground"
          )}
        >
          {odds.away}% win
        </span>
        <div aria-hidden className="flex h-1.5 flex-1 overflow-hidden rounded-full bg-card gap-0.5 ring-1 ring-inset ring-border/50">
          <div
            className="h-full basis-0 rounded-l-full"
            style={{ flexGrow: odds.away, backgroundColor: getTeamLogoColor(away.slug) }}
          />
          <div
            className="h-full basis-0 rounded-r-full"
            style={{ flexGrow: odds.home, backgroundColor: getTeamLogoColor(home.slug) }}
          />
        </div>
        <span
          aria-hidden
          className={cn(
            "shrink-0 whitespace-nowrap group-hover:underline",
            homeFavored ? "font-semibold text-foreground" : "text-muted-foreground"
          )}
        >
          {odds.home}% win
        </span>
      </IntentLink>
    </div>
  )
}

/**
 * One game of a pick list: the time, then the away team, both scores and the home team. The entry
 * form and the public Predictions share it. It sizes to its container, which needs `@container`.
 */
export function PickRow({
  game,
  picked,
  scores,
  odds,
  onOddsClick,
  goalAverages,
  action,
  children,
}: {
  game: { startLabel: string; home: TeamRef; away: TeamRef }
  /** The predicted winner, underlined in its team color. */
  picked: Side | null
  scores: Record<Side, ReactNode>
  /** Pre-game win probabilities shown as a split indicator under the matchup. */
  odds?: GameWinOdds
  /** Optional click handler for the win-odds link (e.g., unsaved-changes guard). */
  onOddsClick?: (event: MouseEvent) => void
  /** Per-team season GF/gm and GA/gm indicators shown beneath each team name. */
  goalAverages?: Partial<Record<Side, TeamGoalAverage>>
  /** Sits with the game's time. */
  action?: ReactNode
  /** Lines under the game, such as its result. */
  children?: ReactNode
}) {
  return (
    <div className="px-2.5 py-3 @min-[34rem]:px-4">
      <div className="grid grid-cols-[minmax(0,1fr)_3.5rem_3.5rem_minmax(0,1fr)] items-center gap-x-2 gap-y-1 @min-[34rem]:grid-cols-[4.5rem_minmax(0,1fr)_3.5rem_3.5rem_minmax(0,1fr)] @min-[34rem]:gap-x-3">
        <div className="relative col-span-full flex min-h-6 items-center justify-center text-xs text-muted-foreground @min-[34rem]:col-span-1 @min-[34rem]:flex-col @min-[34rem]:items-start">
          <span>{game.startLabel}</span>
          {action && <span className="absolute right-0 @min-[34rem]:static">{action}</span>}
        </div>
        <PickTeam side="away" team={game.away} picked={picked === "away"} goalAverage={goalAverages?.away} />
        {scores.away}
        {scores.home}
        <PickTeam side="home" team={game.home} picked={picked === "home"} goalAverage={goalAverages?.home} />
      </div>
      {odds && <WinOddsBar away={game.away} home={game.home} odds={odds} onOddsClick={onOddsClick} />}
      {children}
    </div>
  )
}
