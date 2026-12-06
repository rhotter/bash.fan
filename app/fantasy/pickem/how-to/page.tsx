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
  title: "How Pick'em Works",
  description: "How to predict weekly BASH game scores, win standings, and break ties by total goal error.",
}

export default async function FantasyPickemHowToPage({
  searchParams,
}: {
  searchParams: Promise<{ contest?: string }>
}) {
  const params = await searchParams
  const data = await fetchFantasyHowToPageData(contestParam(params.contest))
  if (!data) notFound()

  return <FantasyHowToPageView data={data} initialGame="pickem" />
}
