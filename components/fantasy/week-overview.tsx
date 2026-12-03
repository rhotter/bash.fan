import { GAME_CARD_CLASS, GAME_CARD_LABEL_CLASS, GameCardScore, GameCardStatusBar, GameCardTeam } from "@/components/game-card"
import { IntentLink } from "@/components/intent-link"
import { TeamLogo } from "@/components/team-logo"
import type { TeamRef, WeekOverview, WeekOverviewGame } from "@/lib/fantasy/week"
import { cn } from "@/lib/utils"

function GameCard({ game, showOdds }: { game: WeekOverviewGame; showOdds: boolean }) {
  const { result } = game
  const odds = showOdds ? game.odds : undefined
  return (
    <li className={GAME_CARD_CLASS}>
      <GameCardStatusBar>
        <span className="whitespace-nowrap text-[10px] text-muted-foreground/50">{game.startLabel}</span>
        {result ? (
          <span className={GAME_CARD_LABEL_CLASS}>Final</span>
        ) : odds ? (
          <IntentLink href="/playoff-odds" className={cn(GAME_CARD_LABEL_CLASS, "transition-colors hover:text-foreground hover:underline")}>
            Win odds
          </IntentLink>
        ) : null}
      </GameCardStatusBar>
      {/* Away on top, as on the Scores page. */}
      <div className="px-3 py-2 flex flex-col gap-1">
        {(["away", "home"] as const).map((side) => {
          const otherSide = side === "home" ? "away" : "home"
          const won = result !== null && result[`${side}Score`] > result[`${otherSide}Score`]
          const favored = result === null && odds !== undefined && odds[side] > odds[otherSide]
          return (
            <GameCardTeam key={side} {...game[side]} won={won}>
              {result ? (
                <GameCardScore score={result[`${side}Score`]} bold={won} />
              ) : odds ? (
                <IntentLink
                  href="/playoff-odds"
                  title="View Playoff Odds"
                  className={cn(
                    "text-xs tabular-nums font-mono shrink-0 text-right hover:underline",
                    favored ? "font-semibold text-foreground" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  {odds[side]}%
                  <span className="sr-only"> win odds</span>
                </IntentLink>
              ) : (
                <GameCardScore score={null} />
              )}
            </GameCardTeam>
          )
        })}
      </div>
      {result && <span className="sr-only">Final {result.homeScore} – {result.awayScore}</span>}
    </li>
  )
}

export function ByeTeams({ teams }: { teams: TeamRef[] }) {
  if (teams.length === 0) return null
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
      <span>Bye:</span>
      {teams.map((team) => (
        <span key={team.slug} className="flex items-center gap-1.5 text-foreground">
          <TeamLogo slug={team.slug} name={team.name} size={16} />
          {team.name}
        </span>
      ))}
    </p>
  )
}

/** The games, Bye team and results for one Week. Shared by /fantasy and the Manager Link page. */
export function WeekOverviewPanel({ overview, showOdds = true }: { overview: WeekOverview; showOdds?: boolean }) {
  return (
    <section aria-label="Week overview" className="space-y-3">
      {overview.games.length === 0 ? (
        <p className="text-sm text-muted-foreground">No games this Week.</p>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {overview.games.map((game) => (
            <GameCard key={game.id} game={game} showOdds={showOdds} />
          ))}
        </ul>
      )}
      <ByeTeams teams={overview.byeTeams} />
    </section>
  )
}
