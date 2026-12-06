import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { FantasyHowToPageView } from "@/components/fantasy/how-to-page-view"
import { fetchFantasyHowToPageData } from "@/lib/cached-page-data"
import { parseContest } from "@/lib/fantasy/view-state"

export const revalidate = 30

type SearchParams = Promise<{ contest?: string; tab?: string; game?: string }>

export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  const params = await searchParams
  const isPickem = params.game === "pickem" || params.tab === "pickem"
  return isPickem
    ? {
        title: "How Pick'em Works",
        description: "How to predict weekly BASH game scores, win standings, and break ties by total goal error.",
      }
    : {
        title: "How Fantasy Works",
        description: "Rules, scoring weights, usage caps, Backups, and Pick'em tiebreakers for BASH Fantasy.",
      }
}

export default async function FantasyHowToPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams
  const contest = params.contest === undefined ? undefined : parseContest(params.contest)
  if (contest === null) notFound()
  const data = await fetchFantasyHowToPageData(contest)
  if (!data) notFound()
  const initialGame = params.game === "pickem" || params.tab === "pickem" ? "pickem" : "fantasy"

  return <FantasyHowToPageView data={data} initialGame={initialGame} />
}
