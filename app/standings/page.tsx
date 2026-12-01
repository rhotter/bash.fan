import { LoadingState } from "@/components/loading-state"
import type { Metadata } from "next"
import { Suspense } from "react"
import { redirect } from "next/navigation"
import { StandingsContent } from "@/components/standings-content"
import { fetchBashData } from "@/lib/fetch-bash-data"
import { fetchPlayoffOddsPageData } from "@/lib/cached-page-data"
import { isValidPlayoffOddsMode, parsePlayoffOddsChartView } from "@/lib/playoff-odds-types"

type StandingsSearchParams = Promise<{ season?: string; view?: string; mode?: string; chart?: string }>

export async function generateMetadata({ searchParams }: { searchParams: StandingsSearchParams }): Promise<Metadata> {
  const { season: rawSeason, view, mode, chart } = await searchParams
  const season = rawSeason && rawSeason !== "all" ? rawSeason : undefined

  if (view === "odds") {
    const isWheel = parsePlayoffOddsChartView(chart) === "wheel"
    const ogParams = new URLSearchParams()
    if (season) ogParams.set("season", season)
    if (isValidPlayoffOddsMode(mode)) ogParams.set("mode", mode)
    if (isWheel) ogParams.set("chart", "wheel")
    const qs = ogParams.toString()
    const ogImageUrl = qs ? `/api/bash/og/playoff-odds?${qs}` : "/api/bash/og/playoff-odds"
    const title = isWheel ? "Championship Odds" : "Playoff Odds"
    const description = isWheel
      ? "Monte Carlo championship odds wheel and round-by-round projections for BASH."
      : "Monte Carlo playoff qualification odds and seed projections for BASH."
    const alt = isWheel ? "BASH Championship Odds Wheel" : "Chance Will Make Playoffs"

    return {
      title,
      description,
      openGraph: {
        title: `${title} | BASH`,
        description,
        images: [{ url: ogImageUrl, width: 1200, height: 630, alt }],
      },
      twitter: {
        card: "summary_large_image",
        title: `${title} | BASH`,
        description,
        images: [ogImageUrl],
      },
    }
  }

  return {
    title: "Standings",
    description:
      "BASH league standings, head-to-head series breakdowns, and Monte Carlo playoff odds & seed projections.",
  }
}

export const revalidate = 30

export default async function StandingsPage({
  searchParams,
}: {
  searchParams: StandingsSearchParams
}) {
  const { season, view, mode } = await searchParams
  if (season === "all") redirect("/stats?season=all")

  const oddsMode = isValidPlayoffOddsMode(mode) ? mode : "weighted"

  const [data, initialPlayoffOdds] = await Promise.all([
    fetchBashData(season),
    view === "odds" ? fetchPlayoffOddsPageData(season, oddsMode) : Promise.resolve(undefined),
  ])

  return (
    <div className="flex flex-1 flex-col bg-background">
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 md:py-8">
        <Suspense fallback={<LoadingState variant="table" label="Loading standings…" />}>
          <StandingsContent initialData={data} initialPlayoffOdds={initialPlayoffOdds} />
        </Suspense>
      </main>
    </div>
  )
}
