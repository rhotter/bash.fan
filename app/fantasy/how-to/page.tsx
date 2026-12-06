import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { FantasyHowToPageView } from "@/components/fantasy/how-to-page-view"
import { fetchFantasyHowToPageData } from "@/lib/cached-page-data"
import { parseContest } from "@/lib/fantasy/view-state"

function contestParam(value: string | undefined) {
  return value === undefined ? undefined : (parseContest(value) ?? "")
}

export const revalidate = 30

export const metadata: Metadata = {
  title: "How Fantasy Works",
  description: "Rules, scoring weights, usage caps, Backups, and Pick'em tiebreakers for BASH Fantasy.",
}

export default async function FantasyHowToPage({
  searchParams,
}: {
  searchParams: Promise<{ contest?: string; tab?: string; game?: string }>
}) {
  const params = await searchParams
  const data = await fetchFantasyHowToPageData(contestParam(params.contest))
  if (!data) notFound()
  const initialGame = params.game === "pickem" || params.tab === "pickem" ? "pickem" : "fantasy"

  return <FantasyHowToPageView data={data} initialGame={initialGame} />
}
