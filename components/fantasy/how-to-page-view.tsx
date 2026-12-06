"use client"

import { ArrowLeft, BookOpen } from "lucide-react"
import { usePathname } from "next/navigation"
import { useEffect, useState } from "react"
import {
  AtAGlanceStrip,
  FantasyFaqAccordion,
  FantasyRulesSection,
  PickemRulesSection,
  PrivacyAndScheduleSection,
  WeeklyLoopSteps,
} from "@/components/fantasy/how-to-content"
import { IntentLink } from "@/components/intent-link"
import { Button } from "@/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DEFAULT_FANTASY_CONFIG, type FantasyConfig } from "@/lib/fantasy/config"
import { fantasyHowToHref, formatCloseSchedule, type HowToGame } from "@/lib/fantasy/how-to"
import { contestLabel, fantasyHref } from "@/lib/fantasy/view-state"

export interface FantasyHowToPageData {
  config: FantasyConfig
  /** Active contest key, or null if no contest is running right now (showing defaults). */
  contest: string | null
  /** True when the current season has more than one contest, so URLs preserve `?contest=`. */
  multipleContests: boolean
  /** True when a contest exists and is currently accepting new Managers. */
  registrationOpen: boolean
  /** True when a contest exists and `/fantasy` is live to visit. */
  hasLiveContest: boolean
}

/**
 * Full-page "How It Works" guide shared by `/fantasy/how-to` and `/fantasy/pickem/how-to`.
 * Combines RunYourPool's scannable onboarding flow (hero CTA, at-a-glance chips, 3-step loop,
 * format tabs, worked examples, FAQ accordion, bottom CTA) with live contest settings.
 */
export function FantasyHowToPageView({
  data,
  initialGame = "fantasy",
}: {
  data: FantasyHowToPageData
  initialGame?: HowToGame
}) {
  const pathname = usePathname()
  const [game, setGame] = useState<HowToGame>(() =>
    pathname === "/fantasy/pickem/how-to" ? "pickem" : initialGame
  )
  const { config, contest, multipleContests, registrationOpen, hasLiveContest } = data
  const urlContest = multipleContests && contest ? contest : undefined

  // Reconcile tab state with Next.js pathname after replaceState or browser Back/Forward across
  // /fantasy/how-to <-> /fantasy/pickem/how-to without snapping back to a stale mount-time initialGame.
  useEffect(() => {
    if (pathname === "/fantasy/pickem/how-to") {
      setGame("pickem")
    } else if (pathname === "/fantasy/how-to") {
      const params = new URLSearchParams(window.location.search)
      const queryPickem = params.get("game") === "pickem" || params.get("tab") === "pickem"
      setGame(queryPickem ? "pickem" : "fantasy")
    }
  }, [pathname])

  const standingsHref = fantasyHref({ tab: game, weekId: null, contest: urlContest })
  const registerHref = contest ? `/fantasy/register?contest=${encodeURIComponent(contest)}` : "/fantasy/register"
  const closeSchedule = formatCloseSchedule(config.lock)
  const hasGoalies = config.lineup.goalies > 0
  const hasBackups = config.lineup.skaterBackups > 0 || config.lineup.goalieBackups > 0
  const fantasyHeroCopy = `Pick a fresh weekly Lineup of BASH skaters${hasGoalies ? (config.lineup.goalies === 1 ? " and a goalie" : " and goalies") : ""}${hasBackups ? " with built-in Backup coverage for missed games" : ""} — no draft required. One free registration includes both Fantasy and Pick'em.`

  function handleGameChange(value: string) {
    const next: HowToGame = value === "pickem" ? "pickem" : "fantasy"
    setGame(next)
    window.history.replaceState(null, "", fantasyHowToHref({ game: next, contest: urlContest }))
    document.title = next === "pickem" ? "How Pick'em Works" : "How Fantasy Works"
  }

  return (
    <div className="flex flex-1 flex-col bg-background">
      <main className="mx-auto w-full max-w-4xl flex-1 space-y-8 px-4 py-5 md:py-8">
        {/* Top back navigation */}
        {hasLiveContest && (
          <div>
            <IntentLink
              href={standingsHref}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <ArrowLeft aria-hidden className="size-4" />
              <span>{game === "pickem" ? "Back to Pick'em standings" : "Back to Fantasy standings"}</span>
            </IntentLink>
          </div>
        )}

        {/* Hero */}
        <header className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/60 px-2.5 py-0.5 font-medium text-foreground">
              <BookOpen aria-hidden className="size-3.5 text-muted-foreground" />
              <span>{contest ? `${contestLabel(contest)} contest rules` : "Standard BASH rules"}</span>
            </span>
            <span className="rounded-full border border-border bg-muted/40 px-2.5 py-0.5">
              Closes {closeSchedule}
            </span>
          </div>

          <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="max-w-2xl space-y-2">
              <h1 className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
                {game === "pickem" ? "How BASH Pick'em works" : "How BASH Fantasy works"}
              </h1>
              <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
                {game === "pickem"
                  ? "Predict the final score of each Week's BASH games — winners decide the standings, and total goal error breaks ties. One free registration includes both Pick'em and weekly Fantasy Lineups."
                  : fantasyHeroCopy}
              </p>
            </div>

            {hasLiveContest && (
              <div className="flex shrink-0 flex-wrap items-center gap-2">
                {registrationOpen && (
                  <Button asChild size="sm">
                    <IntentLink href={registerHref}>Join Fantasy</IntentLink>
                  </Button>
                )}
                <Button asChild variant="outline" size="sm">
                  <IntentLink href={standingsHref}>View standings</IntentLink>
                </Button>
              </div>
            )}
          </div>
        </header>

        {/* Quick-glance contest settings strip */}
        <AtAGlanceStrip config={config} />

        {/* Numbered 3-step weekly loop */}
        <WeeklyLoopSteps config={config} />

        {/* Main game rules switcher */}
        <section aria-labelledby="game-rules-heading" className="space-y-4 scroll-mt-20">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="game-rules-heading" className="text-lg font-semibold tracking-tight text-foreground">
              Game rules &amp; scoring
            </h2>
            <p className="text-xs text-muted-foreground">Two separate standings — play either game or both.</p>
          </div>

          <Tabs value={game} onValueChange={handleGameChange} className="space-y-5">
            <TabsList className="w-full sm:w-fit sm:self-start">
              <TabsTrigger value="fantasy" className="flex-1 sm:flex-initial sm:px-5">
                Fantasy Lineup
              </TabsTrigger>
              <TabsTrigger value="pickem" className="flex-1 sm:flex-initial sm:px-5">
                Pick&apos;em
              </TabsTrigger>
            </TabsList>

            <TabsContent value="fantasy" className="mt-0">
              <FantasyRulesSection config={config} />
            </TabsContent>

            <TabsContent value="pickem" className="mt-0">
              <PickemRulesSection config={config} />
            </TabsContent>
          </Tabs>
        </section>

        {/* Shared schedule, standings & privacy rules */}
        <PrivacyAndScheduleSection config={config} />

        {/* Collapsible FAQ accordion */}
        <FantasyFaqAccordion
          config={config}
          heading={game === "pickem" ? "Pick'em & general questions" : "Fantasy & general questions"}
          categories={game === "pickem" ? ["pickem", "general", "fantasy"] : ["fantasy", "general", "pickem"]}
        />

        {/* Bottom CTA band */}
        {hasLiveContest && (
          <section className="flex flex-col gap-3 rounded-xl border border-border bg-muted/40 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-foreground">
                {registrationOpen ? "Ready to set your picks?" : "Follow the live standings"}
              </h2>
              <p className="text-sm text-muted-foreground">
                {registrationOpen
                  ? `Join in seconds — free, no password required. Picks close ${closeSchedule}.`
                  : "Browse weekly Lineups, Pick'em results, and season totals."}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {registrationOpen && (
                <Button asChild size="sm">
                  <IntentLink href={registerHref}>Join Fantasy</IntentLink>
                </Button>
              )}
              <Button asChild variant="outline" size="sm">
                <IntentLink href={standingsHref}>View standings</IntentLink>
              </Button>
            </div>
          </section>
        )}
      </main>
    </div>
  )
}

export const DEFAULT_HOW_TO_PAGE_DATA: FantasyHowToPageData = {
  config: DEFAULT_FANTASY_CONFIG,
  contest: null,
  multipleContests: false,
  registrationOpen: false,
  hasLiveContest: false,
}
