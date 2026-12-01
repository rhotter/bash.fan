import type { Metadata } from "next"
import { Suspense } from "react"
import { redirect } from "next/navigation"
import { LoadingState } from "@/components/loading-state"
import { PlayoffOddsPageClient } from "@/components/playoff-odds-page-client"
import { fetchPlayoffOddsPageData } from "@/lib/cached-page-data"
import { isValidPlayoffOddsMode, parsePlayoffOddsChartView } from "@/lib/playoff-odds-types"

type PlayoffOddsSearchParams = Promise<{ season?: string; mode?: string; chart?: string }>

export async function generateMetadata({
  searchParams,
}: {
  searchParams: PlayoffOddsSearchParams
}): Promise<Metadata> {
  const { season: rawSeason, mode, chart } = await searchParams
  const season = rawSeason && rawSeason !== "all" ? rawSeason : undefined
  const chartView = parsePlayoffOddsChartView(chart)
  const isWheel = chartView === "wheel"

  const ogParams = new URLSearchParams()
  if (season) ogParams.set("season", season)
  if (isValidPlayoffOddsMode(mode)) ogParams.set("mode", mode)
  if (isWheel) ogParams.set("chart", "wheel")
  const qs = ogParams.toString()
  const ogImageUrl = qs ? `/api/bash/og/playoff-odds?${qs}` : "/api/bash/og/playoff-odds"

  const title = isWheel ? "Championship Odds" : "Playoff Odds"
  const description = isWheel
    ? "BASH Monte Carlo championship odds wheel — round-by-round playoff and Cup probabilities."
    : "BASH Monte Carlo playoff odds predictor — chance to make playoffs, projected finish seed table, and Big Games rooting guide."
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

export const revalidate = 60

export default async function PlayoffOddsPage({
  searchParams,
}: {
  searchParams: PlayoffOddsSearchParams
}) {
  const { season, mode } = await searchParams
  if (season === "all") redirect("/stats?season=all")

  const oddsMode = isValidPlayoffOddsMode(mode) ? mode : "weighted"
  const initialData = await fetchPlayoffOddsPageData(season, oddsMode)

  return (
    <div className="flex flex-1 flex-col bg-background">
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-5 md:py-8">
        <Suspense
          fallback={<LoadingState variant="table" label="Running Monte Carlo playoff simulations…" />}
        >
          <PlayoffOddsPageClient initialData={initialData} />
        </Suspense>
      </main>
    </div>
  )
}
