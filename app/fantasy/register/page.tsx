import type { Metadata } from "next"
import { notFound, redirect } from "next/navigation"
import { HowToSheet } from "@/components/fantasy/how-to-sheet"
import { OpenContestList } from "@/components/fantasy/open-contests"
import { RegistrationForm } from "@/components/fantasy/registration-form"
import { IntentLink } from "@/components/intent-link"
import { formatCloseSchedule, formatLineupSummary } from "@/lib/fantasy/how-to"
import { listCurrentFantasyContests, otherOpenContests, parseContest, pickRegistrationContest } from "@/lib/fantasy/season"
import { contestLabel, fantasyHref } from "@/lib/fantasy/view-state"
import { runStatus, takesRegistrations } from "@/lib/fantasy/week"

export const dynamic = "force-dynamic"
export const metadata: Metadata = {
  title: "Join Fantasy",
  robots: { index: false, follow: false },
}

export default async function FantasyRegisterPage({ searchParams }: { searchParams: Promise<{ contest?: string }> }) {
  const { contest } = await searchParams
  const key = contest === undefined ? undefined : parseContest(contest)
  const contests = key === null ? [] : await listCurrentFantasyContests()
  const now = new Date()
  const season = key === null ? null : pickRegistrationContest(contests, key, now)
  if (!season) notFound()
  if (contests.length > 1 && contest === undefined) redirect(`/fantasy/register?contest=${season.contest}`)

  const name = contestLabel(season.contest)
  const status = runStatus(season.config, now)
  const open = takesRegistrations(status)
  const others = otherOpenContests(contests, season.contest, now)

  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight">Join Fantasy</h1>
        <HowToSheet
          config={season.config}
          contest={contests.length > 1 ? season.contest : undefined}
          triggerLabel="How it works"
        />
      </div>
      {open ? (
        <>
          <p className="mt-3 rounded-md border border-border bg-muted p-3 text-sm">
            You&apos;re registering for the <span className="font-semibold">{name}</span> contest.
            {status === "upcoming" && " It hasn't started, but you can make picks ahead."}
          </p>
          <OpenContestList contests={others} className="mt-3" />
          <div className="mt-3 rounded-md border border-border bg-card p-3 text-xs leading-relaxed text-muted-foreground">
            <p className="font-medium text-foreground">One free registration covers both games:</p>
            <ul className="mt-1 space-y-1">
              <li>
                <span className="font-medium text-foreground">Fantasy Lineup:</span> {formatLineupSummary(season.config.lineup)}.
              </li>
              <li>
                <span className="font-medium text-foreground">Pick&apos;em:</span> Predict final scores — winners decide standings, goal error breaks ties.
              </li>
              <li>
                <span className="font-medium text-foreground">Weekly close:</span> {formatCloseSchedule(season.config.lock)}. No password needed.
              </li>
            </ul>
          </div>
          <p className="mt-3 text-sm text-muted-foreground">
            Your Team Name is public. Your real name is only seen by admins.
          </p>
          {/* Keyed, so one contest's Manager Link can't show under another's name. */}
          <RegistrationForm key={season.contest} contest={season.contest} />
        </>
      ) : (
        <>
          <p role="status" className="mt-3 rounded-md border border-border bg-muted p-3 text-sm">
            Registration for the <span className="font-semibold">{name}</span> contest is closed.
            {others.length === 0 && " No other contest is open to join right now."}
          </p>
          <OpenContestList contests={others} className="mt-3" />
          <p className="mt-4 text-sm">
            <IntentLink
              href={fantasyHref({ tab: "fantasy", weekId: null, contest: contests.length > 1 ? season.contest : undefined })}
              className="font-medium underline"
            >
              View the {name} standings
            </IntentLink>
          </p>
        </>
      )}
    </main>
  )
}
