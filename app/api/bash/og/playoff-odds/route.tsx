import { fetchPlayoffOddsPageData } from "@/lib/cached-page-data"
import {
  generateOGImage,
  generatePlayoffOddsOGImage,
  generatePlayoffWheelOGImage,
} from "@/lib/og-image"
import { isValidPlayoffOddsMode, parsePlayoffOddsChartView } from "@/lib/playoff-odds-types"
import { formatSeasonName } from "@/lib/season-name"

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const rawSeason = searchParams.get("season")
  const season = rawSeason && rawSeason !== "all" ? rawSeason : undefined
  const rawMode = searchParams.get("mode")
  const mode = isValidPlayoffOddsMode(rawMode) ? rawMode : "weighted"
  const chart = parsePlayoffOddsChartView(searchParams.get("chart"))

  try {
    const snapshot = await fetchPlayoffOddsPageData(season, mode)
    const seasonLabel = formatSeasonName(snapshot.seasonName)

    let response: Response
    if (chart === "wheel" && snapshot.teams.length > 0 && (snapshot.playoffRounds?.length ?? 0) > 0) {
      response = generatePlayoffWheelOGImage(snapshot, seasonLabel)
    } else if (snapshot.timeline.length >= 2 && snapshot.teams.length > 0) {
      response = generatePlayoffOddsOGImage(snapshot, seasonLabel)
    } else {
      response = generateOGImage(
        chart === "wheel" ? "Championship Odds" : "Playoff Odds",
        seasonLabel || "bayareastreethockey.com"
      )
    }

    response.headers.set("Cache-Control", "public, s-maxage=30, stale-while-revalidate=60")
    return response
  } catch {
    return generateOGImage(
      chart === "wheel" ? "Championship Odds" : "Playoff Odds",
      "bayareastreethockey.com"
    )
  }
}
