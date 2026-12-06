// @vitest-environment jsdom
import { act, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CloseTime } from "@/components/fantasy/close-time"
import { RegistrationForm } from "@/components/fantasy/registration-form"
import { CopyLink } from "@/components/fantasy/copy-link"
import { SafeAnalytics } from "@/components/safe-analytics"
import { ManagerHistory } from "@/components/fantasy/manager-history"
import { ManagerPanel } from "@/components/fantasy/manager-panel"
import { FantasyPicksEditor } from "@/components/admin/fantasy-picks-editor"
import { LineupFormPanel, SelectionSheet } from "@/components/fantasy/lineup-form"
import { PredictionsFormPanel } from "@/components/fantasy/predictions-form"
import { Predictions } from "@/components/fantasy/standings"
import type { LineupForm } from "@/lib/fantasy/lineups"
import { DEFAULT_FANTASY_CONFIG } from "@/lib/fantasy/config"
import type { SelectionOption } from "@/lib/fantasy/selection-options"
import { FantasyStandingsView } from "@/components/fantasy/standings"
import { FantasyOverviewPanel } from "@/components/admin/fantasy-overview"
import { WeekOverviewPanel } from "@/components/fantasy/week-overview"
import type { FantasyPageData } from "@/lib/fetch-fantasy"
import type { WeekOverview } from "@/lib/fantasy/week"

const refresh = vi.hoisted(() => vi.fn())
const pathname = vi.hoisted(() => ({ value: "/fantasy" }))
type BeforeSend = (event: { type: string; url: string }) => unknown
const sent = vi.hoisted((): { analytics?: BeforeSend; speed?: BeforeSend } => ({}))
vi.mock("@vercel/analytics/next", () => ({
  Analytics: ({ beforeSend }: { beforeSend: BeforeSend }) => {
    sent.analytics = beforeSend
    return <i data-testid="analytics" />
  },
}))
vi.mock("@vercel/speed-insights/next", () => ({
  SpeedInsights: ({ beforeSend }: { beforeSend: BeforeSend }) => {
    sent.speed = beforeSend
    return <i data-testid="speed-insights" />
  },
}))

// PGlite can't start under jsdom, and these components never touch the database.
vi.mock("@/lib/db", () => ({ db: {}, schema: {}, rawSql: vi.fn() }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh, prefetch: vi.fn() }),
  usePathname: () => pathname.value,
  useSearchParams: () => new URLSearchParams(),
}))
vi.mock("@/components/team-logo", () => ({ TeamLogo: ({ name }: { name: string }) => <span role="img" aria-label={name} /> }))

vi.stubGlobal(
  "ResizeObserver",
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
)

let container: HTMLDivElement
let root: Root

const render = (node: ReactNode) => act(async () => root.render(node))

beforeEach(() => {
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const overview: WeekOverview = {
  weekId: "2026-11-07",
  games: [
    {
      id: "g1",
      home: { slug: "seals", name: "Seals" },
      away: { slug: "yetis", name: "Yetis" },
      startLabel: "Sat 9:00a",
      result: { homeScore: 4, awayScore: 2 },
    },
    {
      id: "g2",
      home: { slug: "owls", name: "Owls" },
      away: { slug: "otters", name: "Otters" },
      startLabel: "Sat 10:00a",
      result: null,
    },
  ],
  byeTeams: [{ slug: "bears", name: "Bears" }],
}

describe("WeekOverviewPanel", () => {
  it("shows each game's day and time or result, and the Bye team, without the word Lock", async () => {
    await render(<WeekOverviewPanel overview={overview} />)

    const text = container.textContent ?? ""
    expect(text).toContain("Seals")
    expect(text).toContain("4 – 2")
    expect(text).toContain("Sat 10:00a")
    expect(text).toMatch(/Bye:\s*Bears/)
    expect(text).not.toMatch(/lock/i)
  })

  it("shows win odds on upcoming game cards and keeps Final scores on completed games", async () => {
    const withOdds: WeekOverview = {
      ...overview,
      games: [
        overview.games[0],
        { ...overview.games[1], odds: { away: 64, home: 36 } },
      ],
    }
    await render(<WeekOverviewPanel overview={withOdds} />)

    const [finalCard, upcomingCard] = [...container.querySelectorAll("li")]
    expect(finalCard.textContent).toContain("Final")
    expect(finalCard.textContent).not.toContain("Win odds")
    expect(finalCard.querySelectorAll('a[href="/playoff-odds"]')).toHaveLength(0)
    expect(upcomingCard.textContent).toContain("Win odds")
    expect(upcomingCard.textContent).toContain("64%")
    expect(upcomingCard.textContent).toContain("36%")
    const oddsLinks = [...upcomingCard.querySelectorAll<HTMLAnchorElement>('a[href="/playoff-odds"]')]
    expect(oddsLinks.map((a) => a.textContent)).toEqual(["Win odds", "64% win odds", "36% win odds"])
    expect(upcomingCard.textContent).not.toMatch(/lock/i)
  })

  it("omits win odds when showOdds is false", async () => {
    const withOdds: WeekOverview = {
      ...overview,
      games: [
        overview.games[0],
        { ...overview.games[1], odds: { away: 64, home: 36 } },
      ],
    }
    await render(<WeekOverviewPanel overview={withOdds} showOdds={false} />)

    const [, upcomingCard] = [...container.querySelectorAll("li")]
    expect(upcomingCard.textContent).not.toContain("Win odds")
    expect(upcomingCard.textContent).not.toContain("64%")
    expect(upcomingCard.textContent).not.toContain("36%")
  })
})

const pageData: FantasyPageData = {
  status: "active",
  config: DEFAULT_FANTASY_CONFIG,
  contest: "regular",
  contests: ["regular"],
  otherOpenContests: [],
  nextLockAt: "2026-11-21T16:00:00.000Z",
  timeZone: "America/Los_Angeles",
  openWeekId: "2026-11-14",
  overviews: {
    "2026-11-07": overview,
    "2026-11-14": { weekId: "2026-11-14", games: [], byeTeams: [] },
  },
  weeks: [
    {
      id: "2026-11-07",
      provisional: false,
      rows: [
        {
          rank: 1,
          managerId: 7,
          teamName: "Puck Norris",
          points: 20,
          selections: [
            {
              playerId: 1,
              playerName: "Ada Lovelace",
              teams: [{ slug: "seals", name: "Seals" }],
              kind: "skater",
              isBackup: false,
              outcome: "played",
              points: 20,
              games: [
                {
                  gameId: "g1",
                  matchup: "Seals vs Yetis",
                  points: 20,
                  stats: [
                    { label: "G", value: 2 },
                    { label: "A", value: 0 },
                  ],
                },
              ],
            },
            {
              playerId: 2,
              playerName: "Grace Hopper",
              teams: [{ slug: "yetis", name: "Yetis" }],
              kind: "skater",
              isBackup: false,
              outcome: "absent",
              points: 0,
              games: [],
            },
          ],
        },
      ],
    },
    { id: "2026-11-14", provisional: true, rows: [] },
  ],
  season: { provisional: false, rows: [{ rank: 1, managerId: 7, teamName: "Puck Norris", points: 20 }] },
  pickem: {
    weeks: [
      {
        id: "2026-11-07",
        provisional: true,
        rows: [
          {
            rank: 1,
            managerId: 9,
            teamName: "Oracle",
            correct: 1,
            goalError: 3,
            predictions: [
              { gameId: "g1", homeScore: 5, awayScore: 1, outcome: "correct" },
              { gameId: "g2", homeScore: 2, awayScore: 1, outcome: "pending" },
            ],
          },
        ],
      },
    ],
    season: { provisional: true, rows: [{ rank: 1, managerId: 9, teamName: "Oracle", correct: 1, goalError: 3 }] },
  },
}

async function showRange(name: "Season" | "Weekly") {
  await act(async () => [...container.querySelectorAll('[role="tab"]')].find((t) => t.textContent === name)!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, ctrlKey: false })))
}

/** The Fantasy standings pick the season or a Week from one list. Pick'em still has its tabs. */
async function showScope(value: string) {
  const select = container.querySelector<HTMLSelectElement>('[aria-label="Standings for"]')!
  await act(async () => {
    select.value = value
    select.dispatchEvent(new Event("change", { bubbles: true }))
  })
}

const expander = () => container.querySelector<HTMLButtonElement>('[aria-label="Lineup for Puck Norris"]')!
const openRow = () => act(async () => expander().click())

describe("FantasyStandingsView", () => {
  it("opens on the Season standings, with the Week's overview and Weekly standings in the same list", async () => {
    await render(<FantasyStandingsView data={pageData} view={{ tab: "fantasy", weekId: "2026-11-07" }} />)

    expect(container.querySelector('[aria-label="Week overview"]')?.textContent).toContain("Seals")
    expect(container.querySelector('[aria-label="Season standings"]')?.textContent).toContain("Puck Norris")
    expect(container.querySelector('[aria-label="Weekly standings"]')).toBeNull()

    await showScope("2026-11-07")
    expect(container.querySelector('[aria-label="Weekly standings"]')?.textContent).toContain("Puck Norris")
    expect(container.querySelector('[aria-label="Season standings"]')).toBeNull()
  })

  it("switches to the Weekly standings when a Week is picked", async () => {
    await render(<FantasyStandingsView data={pageData} view={{ tab: "fantasy", weekId: "2026-11-14" }} />)

    await act(async () => [...container.querySelectorAll("a")].find((a) => a.textContent === "Nov 7")!.click())

    expect(container.querySelector('[aria-label="Weekly standings"]')?.textContent).toContain("Puck Norris")
  })

  it("only shows the contest switcher when there is more than one, naming each contest in its link", async () => {
    await render(<FantasyStandingsView data={pageData} view={{ tab: "fantasy", weekId: "2026-11-07" }} />)
    expect(container.querySelector('[aria-label="Contests"]')).toBeNull()

    await render(
      <FantasyStandingsView
        data={{ ...pageData, contest: "playoffs", contests: ["regular", "playoffs"] }}
        view={{ tab: "fantasy", weekId: "2026-11-07", contest: "playoffs" }}
      />
    )
    const links = [...container.querySelectorAll('[aria-label="Contests"] a')]
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/fantasy?contest=regular", "/fantasy?contest=playoffs"])
    expect(links.map((a) => a.textContent)).toEqual(["Regular", "Playoffs"])
    expect(links[1].getAttribute("aria-current")).toBe("page")
    expect([...container.querySelectorAll("a")].find((a) => a.textContent === "Join Fantasy")?.getAttribute("href")).toBe(
      "/fantasy/register?contest=playoffs"
    )
  })

  it("offers another contest that's open to join, even when this one takes nobody", async () => {
    await render(
      <FantasyStandingsView
        data={{
          ...pageData,
          status: "final-week",
          otherOpenContests: [{ contest: "main" }],
        }}
        view={{ tab: "fantasy", weekId: "2026-11-07" }}
      />
    )

    const list = container.querySelector('[aria-label="Other contests open to join"]')!
    expect(list.textContent).toContain("Main is open to join.")
    expect(list.querySelector("a")?.getAttribute("href")).toBe("/fantasy/register?contest=main")
  })

  it("keeps the contest in tab and Week links and the rewritten URL when there is more than one", async () => {
    const replace = vi.spyOn(window.history, "replaceState")
    // No contest in the view, as on a plain /fantasy.
    await render(
      <FantasyStandingsView
        data={{ ...pageData, contest: "playoffs", contests: ["regular", "playoffs"] }}
        view={{ tab: "fantasy", weekId: "2026-11-07" }}
      />
    )
    const links = [...container.querySelectorAll<HTMLAnchorElement>('[aria-label="Weeks"] a, [aria-label="Game"] a')]
    expect(links.length).toBeGreaterThan(0)
    for (const link of links) expect(link.getAttribute("href")).toContain("contest=playoffs")

    await act(async () =>
      links.find((a) => a.textContent === "Pick'em")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }))
    )
    expect(replace).toHaveBeenLastCalledWith(null, "", "/fantasy?contest=playoffs&tab=pickem&week=2026-11-07")
    replace.mockRestore()
  })

  it("links the tabs and Weeks through the URL and marks the current ones", async () => {
    await render(<FantasyStandingsView data={pageData} view={{ tab: "fantasy", weekId: "2026-11-07" }} />)

    const link = (name: string) => [...container.querySelectorAll("a")].find((a) => a.textContent === name)
    expect(link("Pick'em")?.getAttribute("href")).toBe("/fantasy?tab=pickem&week=2026-11-07")
    expect(link("Fantasy")?.getAttribute("aria-current")).toBe("page")
    expect(link("Nov 14")?.getAttribute("href")).toBe("/fantasy?week=2026-11-14")
    expect(link("Nov 7")?.getAttribute("aria-current")).toBe("page")
  })

  it("links each Team Name to its Manager page by id", async () => {
    await render(<FantasyStandingsView initialRange="weekly" data={pageData} view={{ tab: "fantasy", weekId: "2026-11-07" }} />)
    const hrefs = (label: string) =>
      [...container.querySelectorAll(`[aria-label="${label}"] a[href^="/fantasy/manager/"]`)].map((a) => a.getAttribute("href"))
    expect(hrefs("Weekly standings")).toEqual(["/fantasy/manager/7"])
    await showScope("season")
    expect(hrefs("Season standings")).toEqual(["/fantasy/manager/7"])

    await act(async () => [...container.querySelectorAll("a")].find((a) => a.textContent === "Pick'em")!.click())
    expect(hrefs("Weekly standings")).toEqual(["/fantasy/manager/9"])
    await showRange("Season")
    expect(hrefs("Season standings")).toEqual(["/fantasy/manager/9"])
  })

  it("links each Selection to the Player's page, with their game stats inline", async () => {
    await render(<FantasyStandingsView initialRange="weekly" data={pageData} view={{ tab: "fantasy", weekId: "2026-11-07" }} />)
    await openRow()

    const link = container.querySelector('a[href="/player/ada-lovelace"]')
    expect(link?.textContent).toBe("Ada Lovelace")
    expect(container.querySelector('a[href="/player/grace-hopper"]')).not.toBeNull()
    const cells = [...link!.closest("tr")!.querySelectorAll("td")].map((cell) => cell.textContent)
    // G, A, PPG, SHG, PIM, then points.
    expect(cells).toEqual(["2", "0", "0", "0", "0", "20"])
    expect(link!.closest("tr")!.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Seals")
    expect(document.querySelector('[role="dialog"]')).toBeNull()
  })

  it("says why a Selection has no game stats", async () => {
    await render(<FantasyStandingsView initialRange="weekly" data={pageData} view={{ tab: "fantasy", weekId: "2026-11-07" }} />)
    await openRow()

    expect(container.textContent).toContain("Absent")
  })

  it("starts with every row closed, then opens and closes one", async () => {
    await render(<FantasyStandingsView data={pageData} view={{ tab: "fantasy", weekId: "2026-11-07" }} />)
    const player = () => container.querySelector('a[href="/player/ada-lovelace"]')
    expect(expander().getAttribute("aria-expanded")).toBe("false")
    expect(player()).toBeNull()

    await openRow()
    expect(expander().getAttribute("aria-expanded")).toBe("true")
    expect(player()).not.toBeNull()
    const fantasyChevron = expander().parentElement?.querySelector("svg")
    expect(fantasyChevron?.getAttribute("class")).toContain("pointer-events-none")

    await openRow()
    expect(player()).toBeNull()
  })

  it("keeps the Pick'em row chevron non-interactive so clicking it collapses an expanded row", async () => {
    await render(<FantasyStandingsView initialRange="weekly" data={pageData} view={{ tab: "pickem", weekId: "2026-11-07" }} />)
    const pickemExpander = () => container.querySelector<HTMLButtonElement>('[aria-label="Predictions for Oracle"]')!

    await act(async () => pickemExpander().click())
    expect(pickemExpander().getAttribute("aria-expanded")).toBe("true")
    const pickemChevron = pickemExpander().parentElement?.querySelector("svg")
    expect(pickemChevron?.getAttribute("class")).toContain("pointer-events-none")

    await act(async () => pickemExpander().click())
    expect(pickemExpander().getAttribute("aria-expanded")).toBe("false")
  })

  it("opens a season row on the Manager's latest Week with a Lineup, with Weeks they missed disabled", async () => {
    const [first] = pageData.weeks
    const earlier = {
      ...first,
      id: "2026-10-31",
      rows: [{ ...first.rows[0], points: 7, selections: [{ ...first.rows[0].selections[1], playerName: "Alan Turing" }] }],
    }
    await render(
      <FantasyStandingsView data={{ ...pageData, weeks: [earlier, ...pageData.weeks] }} view={{ tab: "fantasy", weekId: "2026-11-07" }} />
    )
    await openRow()
    const weekButtons = () => [...container.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="Week"] button')]
    expect(weekButtons().map((b) => [b.textContent, b.getAttribute("aria-pressed"), b.disabled])).toEqual([
      ["Oct 317", "false", false],
      ["Nov 720", "true", false],
      ["Nov 14–", "false", true],
    ])

    await act(async () => weekButtons()[0].click())
    expect(container.querySelector('a[href="/player/alan-turing"]')).not.toBeNull()
    expect(container.querySelector('a[href="/player/ada-lovelace"]')).toBeNull()
  })

  it("rewrites the URL when a Week is picked from the standings list", async () => {
    const replaceState = vi.spyOn(window.history, "replaceState")
    await render(<FantasyStandingsView data={pageData} view={{ tab: "fantasy", weekId: "2026-11-14" }} />)

    await showScope("2026-11-07")

    expect(replaceState).toHaveBeenLastCalledWith(null, "", "/fantasy?week=2026-11-07")
    replaceState.mockRestore()
  })

  it("never says Lock, showing the day and time instead", async () => {
    await render(<FantasyStandingsView data={pageData} view={{ tab: "fantasy", weekId: "2026-11-07" }} />)

    expect(container.textContent).not.toMatch(/lock/i)
    expect(container.textContent).toMatch(/Sat, Nov 21, 8:00 AM/)
  })

  it("lists the open Week in the sheet with its games, but no standings until it closes", async () => {
    const data = {
      ...pageData,
      openWeekId: "2026-11-14",
      weeks: [pageData.weeks[0]],
    }
    await render(<FantasyStandingsView initialRange="weekly" data={data} view={{ tab: "fantasy", weekId: "2026-11-14" }} />)

    const link = [...container.querySelectorAll("a")].find((a) => a.textContent === "Nov 14")
    expect(link?.getAttribute("aria-current")).toBe("page")
    expect(container.querySelector('[aria-label="Week overview"]')).not.toBeNull()
    expect(container.querySelector('[aria-label="Weekly standings"]')?.textContent).toMatch(/after .* closes/i)
  })

  it("switches tab and Week in place, rewriting the URL without navigating", async () => {
    const replaceState = vi.spyOn(window.history, "replaceState")
    await render(<FantasyStandingsView initialRange="weekly" data={pageData} view={{ tab: "fantasy", weekId: "2026-11-07" }} />)
    const link = (name: string) => [...container.querySelectorAll("a")].find((a) => a.textContent === name)!

    await act(async () => link("Pick'em").click())
    expect(link("Pick'em").getAttribute("aria-current")).toBe("page")
    expect(container.querySelector('[aria-label="Weekly standings"]')?.textContent).toContain("Oracle")
    expect(replaceState).toHaveBeenLastCalledWith(null, "", "/fantasy?tab=pickem&week=2026-11-07")

    await act(async () => link("Nov 14").click())
    expect(link("Nov 14").getAttribute("aria-current")).toBe("page")
    expect(replaceState).toHaveBeenLastCalledWith(null, "", "/fantasy?tab=pickem&week=2026-11-14")
    replaceState.mockRestore()
  })

  it("shows Pick'em standings apart from Fantasy, with each Manager's Predictions", async () => {
    await render(<FantasyStandingsView initialRange="weekly" data={pageData} view={{ tab: "pickem", weekId: "2026-11-07" }} />)

    const expand = container.querySelector<HTMLButtonElement>('[aria-label="Predictions for Oracle"]')!
    expect(expand.getAttribute("aria-expanded")).toBe("false")
    expect(container.textContent).not.toContain("Correct winner")
    await act(async () => expand.click())

    const weekly = container.querySelector('[aria-label="Weekly standings"]')!.textContent ?? ""
    expect(weekly).toContain("Oracle")
    expect(weekly).toContain("Seals vs Yetis")
    expect(weekly).toContain("5 – 1")
    expect(weekly).toContain("Correct winner")
    await showRange("Season")
    expect(container.querySelector('[aria-label="Season standings"]')?.textContent).toContain("Oracle")
    expect(container.textContent).not.toContain("Puck Norris")
  })

  it("says so when nobody predicted a Week or the Week hasn't closed", async () => {
    await render(<FantasyStandingsView initialRange="weekly" data={pageData} view={{ tab: "pickem", weekId: "2026-11-14" }} />)

    expect(container.querySelector('[aria-label="Weekly standings"]')?.textContent).toContain("after this Week closes")
  })
})

describe("FantasyOverviewPanel", () => {
  const weeks = [{ id: "2026-11-07", provisional: false }]
  const row = { rank: 1, points: 20, weeks: [], uses: [], openWeekSubmitted: false }

  it("shows each Manager's real name and flags the duplicates", async () => {
    await render(
      <FantasyOverviewPanel
        overview={{ weeks, managers: [{ ...row, managerId: 7, teamName: "Puck Norris" }, { ...row, managerId: 9, teamName: "Oracle" }] }}
        people={[
          { id: 7, firstName: "Ada", lastName: "Lovelace", duplicate: true },
          { id: 9, firstName: "Grace", lastName: "Hopper", duplicate: false },
        ]}
      />
    )
    expect([...container.querySelectorAll("th")].map((th) => th.textContent)).toEqual(
      expect.arrayContaining(["First name", "Last name"])
    )
    const [first, second] = [...container.querySelectorAll("tbody tr")].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent))
    expect(first.slice(1, 4)).toEqual(["Puck Norris", "Ada", "LovelaceDuplicate name"])
    expect(second.slice(1, 4)).toEqual(["Oracle", "Grace", "Hopper"])
  })

  it("says so when nobody has registered", async () => {
    await render(<FantasyOverviewPanel overview={{ weeks, managers: [] }} people={[]} />)
    const cell = container.querySelector<HTMLTableCellElement>("tbody td")
    expect(cell?.textContent).toBe("No managers registered yet.")
    expect(cell?.colSpan).toBe(container.querySelectorAll("thead th").length)
  })
})

describe("an ended run", () => {
  const join = () => [...container.querySelectorAll("a")].find((a) => a.textContent === "Join Fantasy")
  const view = { tab: "fantasy" as const, weekId: "2026-11-07" }

  it.each([
    ["ended", "This run has ended"],
    ["final-week", "the last Week is being played"],
  ] as const)("says so on the standings, with nothing to join: %s", async (status, message) => {
    await render(<FantasyStandingsView data={{ ...pageData, status }} view={view} />)

    expect(container.textContent).toContain(message)
    expect(container.textContent).not.toContain("Lineups and Predictions close")
    expect(join()).toBeUndefined()
  })

  it("keeps the closed Weeks on the Manager page, with no forms", async () => {
    await render(<ManagerPanel managerId={7} form={{ ...formFixture(), status: "ended", closed: true }} token="t" />)

    expect(container.textContent).toContain("This run has ended")
    expect(container.textContent).toContain("You didn't save a Lineup for this Week.")
    expect(container.querySelector("form")).toBeNull()
  })
})

describe("an upcoming run", () => {
  const upcoming = { ...pageData, status: "upcoming" as const, overviews: {}, weeks: [] }

  it("invites people to join and pick", async () => {
    await render(<FantasyStandingsView data={upcoming} view={{ tab: "fantasy", weekId: "2026-12-05" }} />)

    expect(container.textContent).toContain("You can join and make picks now.")
    expect(container.textContent).not.toContain("No Weeks yet")
    expect([...container.querySelectorAll("a")].some((a) => a.textContent === "Join Fantasy")).toBe(true)
  })

  it("gives a Manager who joined early the forms", async () => {
    await render(<ManagerPanel managerId={7} form={{ ...formFixture(), status: "upcoming" }} token="t" />)

    expect(container.querySelector('[role="tab"]')).not.toBeNull()
    expect(container.querySelector("form")).not.toBeNull()
  })
})

describe("RegistrationForm", () => {
  it("asks for a real name, since it's the only way to reissue a lost link", async () => {
    await render(<RegistrationForm contest="regular" />)

    expect(container.textContent).toMatch(/real name/i)
    expect(container.textContent).toMatch(/only way .* reissue/i)
  })
})

describe("SelectionSheet", () => {
  const options = (): SelectionOption[] =>
    [
      { id: 1, name: "Ada Lovelace", teams: ["seals"], usesLeft: 2, pointsPerGame: 4.5 },
      { id: 2, name: "Bo Jackson", teams: ["yetis"], usesLeft: 0, pointsPerGame: 6 },
    ].map((p) => ({ isGoalie: false, onBye: false, ...p }))

  const body = () => document.body
  const type = (input: HTMLInputElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })

  it("groups Players by game then team, with uses left and points per game", async () => {
    await render(
      <SelectionSheet open onOpenChange={() => {}} title="Skater 1" overview={overview} players={options()} onSelect={() => {}} />
    )

    expect(body().textContent).toContain("Seals vs Yetis · Sat 9:00a")
    const ada = [...body().querySelectorAll("button")].find((b) => b.textContent?.includes("Ada Lovelace"))!
    expect(ada.textContent).toContain("2 uses left")
    expect(ada.textContent).toContain("4.5 pts/g")
  })

  it("shows Players with no uses left but disables them", async () => {
    const onSelect = vi.fn()
    await render(
      <SelectionSheet open onOpenChange={() => {}} title="Skater 1" overview={overview} players={options()} onSelect={onSelect} />
    )

    const bo = [...body().querySelectorAll("button")].find((b) => b.textContent?.includes("Bo Jackson"))!
    expect(bo.disabled).toBe(true)
    expect(bo.textContent).toContain("0 uses left")
  })

  it("searches by name and reports the chosen Player", async () => {
    const onSelect = vi.fn()
    await render(
      <SelectionSheet open onOpenChange={() => {}} title="Skater 1" overview={overview} players={options()} onSelect={onSelect} />
    )

    await type(body().querySelector<HTMLInputElement>('input[type="search"]')!, "love")
    expect(body().textContent).not.toContain("Bo Jackson")
    await act(async () => {
      ;[...body().querySelectorAll("button")].find((b) => b.textContent?.includes("Ada Lovelace"))!.click()
    })

    expect(onSelect).toHaveBeenCalledWith(1)
  })

  it("lets a Manager collapse and expand individual teams", async () => {
    await render(
      <SelectionSheet open onOpenChange={() => {}} title="Skater 1" overview={overview} players={options()} onSelect={() => {}} />
    )

    const teamToggle = (name: string) =>
      [...body().querySelectorAll<HTMLButtonElement>("h4 button")].find((b) => b.textContent?.includes(name))!

    expect(teamToggle("Seals").getAttribute("aria-expanded")).toBe("true")
    expect(body().textContent).toContain("Ada Lovelace")

    await act(async () => teamToggle("Seals").click())
    expect(teamToggle("Seals").getAttribute("aria-expanded")).toBe("false")
    expect(body().textContent).not.toContain("Ada Lovelace")
    expect(body().textContent).toContain("Bo Jackson")

    await act(async () => teamToggle("Seals").click())
    expect(teamToggle("Seals").getAttribute("aria-expanded")).toBe("true")
    expect(body().textContent).toContain("Ada Lovelace")
  })

  it("supports Collapse all / Expand all and auto-expands collapsed teams while searching", async () => {
    await render(
      <SelectionSheet open onOpenChange={() => {}} title="Skater 1" overview={overview} players={options()} onSelect={() => {}} />
    )

    const toggleAll = () =>
      [...body().querySelectorAll("button")].find(
        (b) => b.textContent === "Collapse all" || b.textContent === "Expand all"
      )!

    expect(toggleAll().textContent).toBe("Collapse all")
    expect(toggleAll().getAttribute("aria-expanded")).toBe("true")

    await act(async () => toggleAll().click())
    expect(toggleAll().textContent).toBe("Expand all")
    expect(toggleAll().getAttribute("aria-expanded")).toBe("false")
    expect(body().textContent).not.toContain("Ada Lovelace")
    expect(body().textContent).not.toContain("Bo Jackson")

    // Searching reveals matching Players even inside collapsed teams, and team headers stay disabled while searching.
    const search = body().querySelector<HTMLInputElement>('input[type="search"]')!
    await type(search, "love")
    expect(body().textContent).toContain("Ada Lovelace")
    expect(body().textContent).not.toContain("Bo Jackson")
    const sealsHeaderDuringSearch = [...body().querySelectorAll<HTMLButtonElement>("h4 button")].find((b) =>
      b.textContent?.includes("Seals")
    )!
    expect(sealsHeaderDuringSearch.disabled).toBe(true)
    await act(async () => sealsHeaderDuringSearch.click())

    // Clearing the search restores the pre-search collapsed state, and Expand all opens everything again.
    await type(search, "")
    expect(body().textContent).not.toContain("Ada Lovelace")
    await act(async () => toggleAll().click())
    expect(toggleAll().textContent).toBe("Collapse all")
    expect(body().textContent).toContain("Ada Lovelace")
    expect(body().textContent).toContain("Bo Jackson")
  })
})

function formFixture(): LineupForm {
  return {
    teamName: "Puck Norris",
    contest: "regular",
    overview,
    week: { id: "2026-11-07", lockAt: "2026-11-07T16:00:00.000Z", timeZone: "America/Los_Angeles" },
    noGames: false,
    status: "active",
    weekIds: ["2026-11-07"],
    closed: false,
    slots: { skaters: 2, goalies: 1, skaterBackups: 1, goalieBackups: 0 },
    config: {
      ...DEFAULT_FANTASY_CONFIG,
      lineup: { skaters: 2, goalies: 1, skaterBackups: 1, goalieBackups: 0 },
    },
    players: [
      { id: 1, name: "Ada Lovelace", team: "Seals", teams: ["seals"], isGoalie: false, onBye: false, skaterUsesLeft: 2, goalieUsesLeft: null, goaliePointsPerGame: 1.5, skaterPointsPerGame: 4.5 },
      { id: 2, name: "Bo Jackson", team: "Yetis", teams: ["yetis"], isGoalie: false, onBye: false, skaterUsesLeft: 0, goalieUsesLeft: null, goaliePointsPerGame: 6, skaterPointsPerGame: 6 },
      { id: 3, name: "Cy Clark", team: "Yetis", teams: ["yetis"], isGoalie: false, onBye: false, skaterUsesLeft: 1, goalieUsesLeft: null, goaliePointsPerGame: 3, skaterPointsPerGame: 3 },
      { id: 7, name: "Gus Goalie", team: "Seals", teams: ["seals"], isGoalie: true, onBye: false, skaterUsesLeft: null, goalieUsesLeft: 3, goaliePointsPerGame: 8, skaterPointsPerGame: 2.5 },
    ],
    defaultGoalieIds: [7],
    goalieSlotOptional: false,
    lineup: { skaters: [1], goalies: [7], skaterBackups: [], goalieBackups: [] },
    history: { points: 0, weeks: [] },
    predictions: [],
    pickemHistory: { correct: 0, goalError: 0, weeks: [] },
  }
}

describe("LineupFormPanel", () => {
  const form = formFixture()
  const button = (name: string) =>
    [...document.body.querySelectorAll("button")].find(
      (b) => b.textContent?.includes(name) || b.getAttribute("aria-label")?.includes(name)
    )!

  it("shows the saved Lineup in its slots, without the word Lock", async () => {
    await render(<LineupFormPanel form={form} token="t" />)

    expect(button("Ada Lovelace")).toBeDefined()
    expect(button("Gus Goalie")).toBeDefined()
    expect(container.textContent).not.toMatch(/lock/i)
  })

  it("groups slots by kind, each Backup after the starters it covers", async () => {
    await render(<LineupFormPanel form={form} token="t" />)

    // The outer fieldset only locks the form while it saves.
    const groups = [...container.querySelectorAll("fieldset fieldset")].map((group) => [
      group.querySelector("legend")?.textContent,
      [...group.querySelectorAll("li button")].map((b) => b.getAttribute("aria-label")),
    ])
    expect(groups).toEqual([
      ["Skaters", ["Skater 1: Ada Lovelace", "Skater 2: Choose a Player", "Skater Backup: Choose a Player"]],
      ["Goalie", ["Goalie: Gus Goalie"]],
    ])
  })

  it("shows a chosen Player's game, points per game and uses left on the card", async () => {
    await render(<LineupFormPanel form={form} token="t" />)

    const card = button("Skater 1").textContent
    expect(card).toContain("Sat 9:00a vs Yetis")
    expect(card).toContain("4.5 pts/g")
    expect(card).toContain("2 uses left")
    expect(button("Goalie").textContent).toContain("3 uses left")
    expect(button("Goalie").textContent).toContain("8.0 pts/g")
  })

  it("says which empty slots are required, and that a saved Player has a Bye", async () => {
    const players = form.players.map((p) => (p.id === 1 ? { ...p, teams: ["bears"], onBye: true } : p))
    await render(<LineupFormPanel form={{ ...form, players }} token="t" />)

    expect(button("Skater 1").textContent).toContain("Bye this Week")
    expect(button("Skater 2").textContent).toContain("Required to save")
    expect(button("Skater Backup").textContent).toContain("Optional")
  })

  it("flags unsaved changes beside the Save button once a slot changes", async () => {
    await render(<LineupFormPanel form={form} token="t" />)
    expect(container.textContent).not.toContain("Unsaved changes")

    await act(async () => button("Skater 2").click())
    await act(async () => button("Cy Clark").click())

    expect(button("Save Lineup").parentElement?.textContent).toContain("Unsaved changes")
    expect(container.textContent).not.toContain("Your saved Lineup is shown")
    expect(container.textContent).toContain("Scoring & Backup rules")
  })

  it("fills a slot from the sheet, listing a Player with no uses left as disabled", async () => {
    await render(<LineupFormPanel form={form} token="t" />)

    await act(async () => button("Skater 2").click())
    expect(button("Bo Jackson").disabled).toBe(true)
    await act(async () => button("Cy Clark").click())

    expect(container.textContent).toContain("Cy Clark")
    expect(document.body.textContent).not.toContain("Seals vs Yetis")
  })

  it("shows quick Skater and Goalie scoring reminders via ? tooltips next to each section title and hides Goalie when goalies === 0", async () => {
    const customForm = {
      ...formFixture(),
      config: {
        ...formFixture().config,
        weights: {
          skater: { goal: 12, assist: 4, ppg: 2, shg: 3, pim: 2 },
          goalie: { save: 1, goalAgainst: -4, win: 6, shutout: 10 },
        },
      },
    }
    await render(<LineupFormPanel form={customForm} token="t" />)

    const skaterTip = container.querySelector<HTMLButtonElement>('button[aria-label="How skater scoring works"]')!
    const goalieTip = container.querySelector<HTMLButtonElement>('button[aria-label="How goalie scoring works"]')!
    expect(skaterTip).toBeTruthy()
    expect(goalieTip).toBeTruthy()
    // Tooltips sit outside <legend> so fieldset accessible names remain cleanly "Skaters" / "Goalie".
    expect(skaterTip.closest("legend")).toBeNull()
    expect(goalieTip.closest("legend")).toBeNull()

    await act(async () => skaterTip.click())
    const skaterContent = document.body.querySelector('[data-slot="tooltip-content"]')!
    expect(skaterContent.textContent).toContain("Skater scoring")
    expect(skaterContent.textContent).toContain("+12")
    expect(skaterContent.textContent).toContain("+4")
    expect(skaterContent.textContent).toContain("Skater slots count skater stats only.")

    // Clicking the trigger a second time closes the tooltip.
    await act(async () => skaterTip.click())
    expect(document.body.querySelector('[data-slot="tooltip-content"]')).toBeNull()

    await act(async () => goalieTip.click())
    const goalieContent = [...document.body.querySelectorAll('[data-slot="tooltip-content"]')].find((el) =>
      el.textContent?.includes("Goalie scoring")
    )!
    expect(goalieContent.textContent).toContain("-4")
    expect(goalieContent.textContent).toContain("+6")
    expect(goalieContent.textContent).toContain("Goalie slots count goalie stats only.")
    expect(container.textContent).not.toContain("Unsaved changes")

    // A skater-only contest hides the Goalie section and tooltip completely.
    const skaterOnlySlots = { skaters: 2, goalies: 0, skaterBackups: 1, goalieBackups: 0 }
    await render(
      <LineupFormPanel
        form={{
          ...customForm,
          slots: skaterOnlySlots,
          config: { ...customForm.config, lineup: skaterOnlySlots },
        }}
        token="t"
      />
    )
    expect(container.querySelector('button[aria-label="How goalie scoring works"]')).toBeNull()
    expect(container.textContent).not.toContain("Show every rostered Player in goalie slots")
  })
})

describe("admin pick entry", () => {
  const url = "/api/bash/admin/seasons/s1/fantasy/managers/7"
  const fetchMock = vi.fn()
  const button = (name: string) =>
    [...document.body.querySelectorAll("button")].find(
      (b) => b.textContent?.includes(name) || b.getAttribute("aria-label")?.includes(name)
    )
  const submit = () => act(async () => container.querySelector("form")!.requestSubmit())
  const respond = (status: number, body: object) =>
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }))

  // Restores only fetch: unstubbing every global would also drop the file's ResizeObserver.
  const realFetch = globalThis.fetch
  beforeEach(() => {
    fetchMock.mockReset()
    globalThis.fetch = fetchMock
  })
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it("saves a Lineup through the admin route, with no Manager token or closing time", async () => {
    respond(200, { saved: true })
    const onSaved = vi.fn()
    await render(<LineupFormPanel form={formFixture()} adminUrl={url} onSaved={onSaved} />)
    expect(container.textContent).not.toContain("closes")

    await submit()

    const [target, init] = fetchMock.mock.calls[0]
    expect(target).toBe(`${url}/lineup`)
    expect(init.headers.Authorization).toBeUndefined()
    expect(JSON.parse(init.body)).toMatchObject({ weekId: "2026-11-07", overrideCap: false })
    expect(onSaved).toHaveBeenCalled()
  })

  it("lets an admin choose a Player with no uses left", async () => {
    await render(<LineupFormPanel form={formFixture()} adminUrl={url} />)

    await act(async () => button("Skater 2")!.click())

    expect((button("Bo Jackson") as HTMLButtonElement).disabled).toBe(false)
  })

  it("asks before going over the Usage Cap, then sends the override", async () => {
    respond(422, { error: "That Lineup can't be saved.", errors: ["at-usage-cap"], canOverride: true })
    respond(200, { saved: true })
    await render(<LineupFormPanel form={formFixture()} adminUrl={url} />)
    await submit()
    expect(container.textContent).toContain("no uses left")

    await act(async () => button("Save over the cap")!.click())

    expect(JSON.parse(fetchMock.mock.calls[1][1].body).overrideCap).toBe(true)
    expect(button("Save over the cap")).toBeUndefined()
  })

  it("offers no override for any other rule", async () => {
    respond(422, { error: "That Lineup can't be saved.", errors: ["duplicate-player"], canOverride: false })
    await render(<LineupFormPanel form={formFixture()} adminUrl={url} />)

    await submit()

    expect(button("Save over the cap")).toBeUndefined()
  })

  it("saves Predictions through the admin route", async () => {
    respond(200, { saved: true })
    const week = formFixture().week
    await render(<PredictionsFormPanel overview={overview} saved={[]} week={week} adminUrl={url} />)
    expect(container.textContent).not.toContain("Predictions close")

    await submit()

    const [target, init] = fetchMock.mock.calls[0]
    expect(target).toBe(`${url}/predictions`)
    expect(init.headers.Authorization).toBeUndefined()
  })
})

describe("the admin picks editor", () => {
  const picks = { weekIds: ["2026-10-31", "2026-11-07"], openWeekId: "2026-11-07", closed: false, form: formFixture() }
  const render_ = () => render(<FantasyPicksEditor picks={picks} adminUrl="/admin-url" pageHref="/managers/7" />)
  const tab = (name: string) => [...container.querySelectorAll('[role="tab"]')].find((t) => t.textContent === name)!
  const activate = (name: string) =>
    act(async () => {
      tab(name).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, ctrlKey: false }))
    })
  const score = () => container.querySelector<HTMLInputElement>('input[aria-label^="Seals score"]')!
  const typeScore = (value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(score(), value)
      score().dispatchEvent(new Event("input", { bubbles: true }))
    })
  const otherWeek = () => container.querySelector<HTMLAnchorElement>('a[href="/managers/7?week=2026-10-31"]')!
  /** Clicks the other Week, and says whether the click was allowed to navigate. */
  const leave = async () => {
    let allowed = true
    const watch = (event: Event) => {
      allowed = !event.defaultPrevented
      event.preventDefault()
    }
    window.addEventListener("click", watch)
    await act(async () => otherWeek().click())
    window.removeEventListener("click", watch)
    return allowed
  }

  afterEach(() => vi.restoreAllMocks())

  it("keeps unsaved picks while switching tabs", async () => {
    await render_()
    await activate("Predictions")
    await typeScore("5")

    await activate("Lineup")
    await activate("Predictions")

    expect(score().value).toBe("5")
  })

  it("asks before leaving a Week with unsaved picks, even from the other tab", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false)
    await render_()
    await activate("Predictions")
    await typeScore("5")
    // The untouched Lineup form must not overwrite what the Predictions form reported.
    await activate("Lineup")

    await leave()

    expect(confirm).toHaveBeenCalledWith("Discard your unsaved changes?")
  })

  it("lets an admin leave without asking when nothing has changed", async () => {
    const confirm = vi.spyOn(window, "confirm")
    await render_()

    await leave()

    expect(confirm).not.toHaveBeenCalled()
  })
})

describe("ManagerPanel", () => {
  const form = formFixture()
  const tab = (name: string) => [...container.querySelectorAll('[role="tab"]')].find((t) => t.textContent === name)!
  const activate = (el: Element) =>
    act(async () => {
      el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, ctrlKey: false }))
    })

  it("shows Lineup and Predictions tabs, with the Week overview on Lineup", async () => {
    await render(<ManagerPanel managerId={7} form={form} token="t" />)

    expect(container.querySelector('[aria-label="Week overview"]')?.textContent).toContain("Seals")
    expect([...container.querySelectorAll('[role="tab"]')].map((t) => t.textContent)).toEqual([
      "Lineup",
      "Predictions",
    ])
    expect(tab("Lineup").getAttribute("aria-selected")).toBe("true")
    expect(container.textContent).toContain("Skater 2")

    await activate(tab("Predictions"))
    const panel = container.querySelector('[aria-label="Week overview"]')!.closest('[role="tabpanel"]')!
    expect(panel.getAttribute("data-state")).toBe("inactive")
  })

  it("hides win odds on the Lineup tab overview while showing them in the Predictions tab", async () => {
    const withOddsForm = {
      ...form,
      overview: {
        ...overview,
        games: [
          overview.games[0],
          { ...overview.games[1], odds: { away: 64, home: 36 } },
        ],
      },
    }
    await render(<ManagerPanel managerId={7} form={withOddsForm} token="t" />)

    const overviewText = container.querySelector('[aria-label="Week overview"]')?.textContent ?? ""
    expect(overviewText).not.toContain("Win odds")
    expect(overviewText).not.toContain("64%")
    expect(overviewText).not.toContain("36%")

    await activate(tab("Predictions"))
    const predictionsPanel = container.querySelector('[role="tabpanel"][data-state="active"]')?.textContent ?? ""
    expect(predictionsPanel).toContain("64% win")
    expect(predictionsPanel).toContain("36% win")
  })

  it("asks before following a Pick'em odds link when there are unsaved changes", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false)
    const withOddsForm = {
      ...form,
      overview: {
        ...overview,
        games: [
          overview.games[0],
          { ...overview.games[1], odds: { away: 64, home: 36 } },
        ],
      },
    }
    await render(<ManagerPanel managerId={7} form={withOddsForm} token="t" />)
    await activate(tab("Predictions"))
    const score = container.querySelector<HTMLInputElement>('input[aria-label^="Seals score"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(score, "3")
      score.dispatchEvent(new Event("input", { bubbles: true }))
    })

    const oddsLink = container.querySelector<HTMLAnchorElement>('[role="tabpanel"][data-state="active"] a[href="/playoff-odds"]')!
    const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })
    await act(async () => {
      oddsLink.dispatchEvent(click)
    })

    expect(confirm).toHaveBeenCalledWith("Discard your unsaved changes?")
    expect(click.defaultPrevented).toBe(true)
    confirm.mockRestore()
  })

  it("shows the season totals, with a link to the full results", async () => {
    await render(<ManagerPanel managerId={7} form={{ ...form, history: { points: 42, weeks: [] } }} token="t" />)

    expect(container.textContent).toContain("Season: 42 Fantasy points")
    expect(container.querySelector('a[href="/fantasy/manager/7"]')?.textContent).toBe("Season results")
  })

  it("shows a closed Week's Lineup and Predictions with their results, read only", async () => {
    const week = { id: "2026-11-07", provisional: false }
    const closed = {
      ...form,
      closed: true,
      history: { points: 20, weeks: [{ ...week, points: 20, selections: pageData.weeks[0].rows[0].selections }] },
      pickemHistory: {
        correct: 1,
        goalError: 3,
        weeks: [{ ...week, correct: 1, goalError: 3, games: overview.games, predictions: [{ gameId: "g1", homeScore: 5, awayScore: 1, outcome: "correct" as const }] }],
      },
    }
    await render(<ManagerPanel managerId={7} form={closed} token="t" />)

    expect(container.textContent).toContain("20 points")
    expect(container.querySelector('a[href="/player/ada-lovelace"]')).not.toBeNull()

    await activate(tab("Predictions"))

    expect(container.textContent).toContain("1 correct, 3 goals off")
    expect(container.textContent).toContain("Correct winner")
    expect(container.querySelector("form")).toBeNull()
    expect(container.querySelector("input")).toBeNull()
  })

  it("says so when a closed Week has no Predictions", async () => {
    await render(<ManagerPanel managerId={7} form={{ ...form, closed: true }} token="t" />)
    await activate(tab("Predictions"))

    expect(container.textContent).toContain("You made no Predictions for this Week.")
  })

  const weekLinks = () => [...container.querySelectorAll<HTMLAnchorElement>('[aria-label="Weeks"] a')]

  it("links to each Week by its own URL, the one shown included, and marks it", async () => {
    await render(<ManagerPanel managerId={7} form={{ ...form, weekIds: ["2026-11-07", "2026-11-14"] }} token="t" />)

    expect(weekLinks().map((a) => a.getAttribute("href"))).toEqual(["/fantasy/m/t?week=2026-11-07", "/fantasy/m/t?week=2026-11-14"])
    expect(weekLinks().map((a) => a.getAttribute("aria-current"))).toEqual(["page", null])
  })

  it("has no Week picker with only one Week to pick", async () => {
    await render(<ManagerPanel managerId={7} form={form} token="t" />)

    expect(container.querySelector('[aria-label="Weeks"]')).toBeNull()
  })

  it("asks before leaving a Week with unsaved changes, and stays if refused", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false)
    await render(<ManagerPanel managerId={7} form={{ ...form, weekIds: ["2026-11-07", "2026-11-14"] }} token="t" />)
    await activate(tab("Predictions"))
    const score = container.querySelector<HTMLInputElement>('input[aria-label^="Seals score"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(score, "3")
      score.dispatchEvent(new Event("input", { bubbles: true }))
    })

    const click = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })
    await act(async () => {
      weekLinks()[1].dispatchEvent(click)
    })

    expect(confirm).toHaveBeenCalledWith("Discard your unsaved changes?")
    expect(click.defaultPrevented).toBe(true)
    confirm.mockRestore()
  })
})

describe("PredictionsFormPanel", () => {
  const week = { id: "2026-11-07", lockAt: "2026-11-07T16:00:00.000Z", timeZone: "America/Los_Angeles" }
  const box = (label: string) => container.querySelector<HTMLInputElement>(`input[aria-label^="${label}"]`)!
  const setValue = (input: HTMLInputElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value)
      input.dispatchEvent(new Event("input", { bubbles: true }))
    })
  const submit = () => act(async () => container.querySelector("form")!.requestSubmit())
  const fetchMock = vi.fn()

  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal("fetch", fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it("lists every game with two score boxes, filled from saved Predictions", async () => {
    await render(
      <PredictionsFormPanel overview={overview} saved={[{ gameId: "g1", homeScore: 4, awayScore: 1 }]} week={week} token="t" />
    )

    expect(container.querySelectorAll("input")).toHaveLength(4)
    expect(box("Seals score").value).toBe("4")
    expect(box("Yetis score").value).toBe("1")
    expect(box("Owls score").value).toBe("")
    expect(container.textContent).not.toMatch(/lock/i)
  })

  it("clears a game in one click, so the save leaves it out", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ saved: true }), { status: 200 }))
    await render(
      <PredictionsFormPanel overview={overview} saved={[{ gameId: "g1", homeScore: 4, awayScore: 1 }]} week={week} token="t" />
    )

    await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Clear Seals vs Yetis"]')!.click())

    expect(box("Seals score").value).toBe("")
    expect(box("Yetis score").value).toBe("")
    expect(container.textContent).toContain("Unsaved changes")
    await submit()
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).predictions).toEqual([])
    expect(container.textContent).not.toContain("Unsaved changes")
  })

  it("leads with picking the winner, shows who the scores pick, and calls scores a tiebreaker", async () => {
    await render(<PredictionsFormPanel overview={overview} saved={[]} week={week} token="t" />)
    expect(container.textContent).toContain("Pick the winner of each game")
    expect(container.textContent).toContain("only break ties")
    expect(container.textContent).toContain("No pick yet")

    await setValue(box("Seals score"), "2")
    await setValue(box("Yetis score"), "5")

    expect(container.textContent).toContain("Your pick: Yetis wins")
  })

  it("refuses ties, half a game and out-of-range scores before sending", async () => {
    await render(<PredictionsFormPanel overview={overview} saved={[]} week={week} token="t" />)

    await setValue(box("Seals score"), "3")
    await setValue(box("Yetis score"), "3")
    await submit()
    expect(container.textContent).toContain("can't end tied")

    await setValue(box("Yetis score"), "")
    await submit()
    expect(container.textContent).toContain("enter both scores")

    await setValue(box("Yetis score"), "31")
    await submit()
    expect(container.textContent).toContain("0 to 30")
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("moves to the next box once a score is typed, waiting after a 1", async () => {
    await render(<PredictionsFormPanel overview={overview} saved={[]} week={week} token="t" />)
    const inputs = [...container.querySelectorAll("input")]
    inputs[0].focus()

    await setValue(inputs[0], "1")
    expect(document.activeElement).toBe(inputs[0])
    await setValue(inputs[0], "12")
    expect(document.activeElement).toBe(inputs[1])
    await setValue(inputs[1], "4")
    expect(document.activeElement).toBe(inputs[2])
  })

  it("lists the away team's box first, and counts the games picked", async () => {
    await render(<PredictionsFormPanel overview={overview} saved={[]} week={week} token="t" />)
    const [first, second] = [...container.querySelectorAll("input")].map((input) => input.getAttribute("aria-label"))
    expect(first).toBe(`${overview.games[0].away.name} score, Seals vs Yetis`)
    expect(second).toBe(`${overview.games[0].home.name} score, Seals vs Yetis`)
    expect(container.textContent).toContain("0 of 2 games picked")

    await setValue(box("Seals score"), "4")
    await setValue(box("Yetis score"), "2")

    expect(container.textContent).toContain("1 of 2 games picked")
  })

  it("keeps only digits", async () => {
    await render(<PredictionsFormPanel overview={overview} saved={[]} week={week} token="t" />)

    await setValue(box("Seals score"), "-3")

    expect(box("Seals score").value).toBe("3")
  })

  it("sends only the games with scores, as one save for the Week", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ saved: true }), { status: 200 }))
    await render(<PredictionsFormPanel overview={overview} saved={[]} week={week} token="secret" />)

    await setValue(box("Seals score"), "4")
    await setValue(box("Yetis score"), "2")
    await submit()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(String(url)).toContain("/api/bash/fantasy/predictions")
    expect(JSON.parse(init.body)).toEqual({ weekId: "2026-11-07", predictions: [{ gameId: "g1", homeScore: 4, awayScore: 2 }] })
    expect(init.headers.Authorization).toBe("Bearer secret")
    expect(container.textContent).toContain("Saved")
  })

  it("shows win odds and GF/gm & GA/gm indicators per team while picking, omitting missing averages", async () => {
    const enriched: WeekOverview = {
      ...overview,
      games: [
        { ...overview.games[0], result: null, odds: { away: 70, home: 30 } },
        overview.games[1],
      ],
      teamGoalAverages: {
        yetis: { gp: 6, gfPerGame: 4.5, gaPerGame: 1.8 },
        seals: { gp: 6, gfPerGame: 1.5, gaPerGame: 5.2 },
      },
    }
    await render(<PredictionsFormPanel overview={enriched} saved={[]} week={week} token="t" />)

    const [firstRow, secondRow] = [...container.querySelectorAll("li")]
    expect(firstRow.textContent).toContain("Win odds: Yetis 70%, Seals 30%")
    expect(firstRow.textContent).toContain("70% win")
    expect(firstRow.textContent).toContain("30% win")
    expect(firstRow.textContent).toContain("4.5 GF/gm")
    expect(firstRow.textContent).toContain("1.8 GA/gm")
    expect(firstRow.textContent).toContain("1.5 GF/gm")
    expect(firstRow.textContent).toContain("5.2 GA/gm")
    // Second game has neither odds nor goal averages (0 GP): no misleading 0.0 or win odds shown.
    expect(secondRow.textContent).not.toContain("GF/gm")
    expect(secondRow.textContent).not.toContain("GA/gm")
    expect(secondRow.textContent).not.toContain("Win odds")

    const barSegments = [...firstRow.querySelectorAll<HTMLDivElement>(".basis-0")]
    expect(barSegments).toHaveLength(2)
    const styles = barSegments.map((el) => el.getAttribute("style") ?? "")
    expect(styles[0]).toContain("flex-grow: 70")
    expect(styles[0]).toMatch(/rgb\(211, 211, 211\)|#D3D3D3/i)
    expect(styles[1]).toContain("flex-grow: 30")
    expect(styles[1]).toMatch(/rgb\(149, 184, 147\)|#95B893/i)

    const firstOddsLink = firstRow.querySelector<HTMLAnchorElement>('a[href="/playoff-odds"]')
    expect(firstOddsLink).not.toBeNull()
    expect(firstOddsLink?.textContent).toContain("70% win")
    expect(firstOddsLink?.textContent).toContain("30% win")
    expect(firstOddsLink?.querySelectorAll(".basis-0")).toHaveLength(2)
    expect(secondRow.querySelector('a[href="/playoff-odds"]')).toBeNull()
  })
})

describe("CloseTime", () => {
  afterEach(() => vi.useRealTimers())
  const lockAt = "2026-11-07T16:00:00.000Z"

  it.each([
    ["2026-11-05T13:00:00.000Z", "Closes Sat 8am·2d 3h"],
    ["2026-11-07T12:48:00.000Z", "Closes Sat 8am·3h 12m"],
    ["2026-11-07T15:48:00.000Z", "Closes Sat 8am·12m"],
    ["2026-11-07T15:59:30.000Z", "Closes Sat 8am·<1m"],
    ["2026-11-07T16:00:00.000Z", "Closed"],
  ])("counts down from %s", async (now, expected) => {
    vi.useFakeTimers({ now: new Date(now) })
    await render(<CloseTime lockAt={lockAt} timeZone="America/Los_Angeles" />)

    const line = container.querySelector("p")
    expect(line?.getAttribute("title")).toBe("Picks close Saturday, Nov 7, 8:00 AM PST")
    expect(container.textContent).toContain(expected)
    expect(container.textContent).not.toMatch(/lock/i)
  })

  it("keeps minutes in the compact close time when not on the hour", async () => {
    vi.useFakeTimers({ now: new Date("2026-11-07T14:00:00.000Z") })
    await render(<CloseTime lockAt="2026-11-07T16:30:00.000Z" timeZone="America/Los_Angeles" />)

    expect(container.textContent).toContain("Closes Sat 8:30am·2h 30m")
  })
})

describe("Predictions", () => {
  const game = { ...overview.games[0], result: { homeScore: 6, awayScore: 1 } }
  const skipped = { ...overview.games[1], result: null }

  it("shows each final score away first, how far off the pick was, and the games skipped", async () => {
    await render(
      <Predictions row={{ predictions: [{ gameId: game.id, homeScore: 2, awayScore: 3, outcome: "wrong" }] }} games={[game, skipped]} />
    )

    const [first, second] = [...container.querySelectorAll("li")].map((li) => li.textContent)
    expect(first).toContain("Final 1–6")
    expect(first).toContain("Wrong winner, 6 goals off")
    expect(second).toContain("Skipped")
  })

  it("gives a forfeited game no goals off", async () => {
    await render(
      <Predictions row={{ predictions: [{ gameId: game.id, homeScore: 2, awayScore: 3, outcome: "void" }] }} games={[game]} />
    )

    expect(container.textContent).toContain("Forfeited, doesn't count")
    expect(container.textContent).not.toContain("goals off")
  })
})

describe("ManagerHistory", () => {
  it("lists the Manager's locked Weeks of Predictions with each game's outcome", async () => {
    const pickem = {
      correct: 1,
      goalError: 3,
      weeks: [
        {
          id: "2026-11-07",
          provisional: false,
          correct: 1,
          goalError: 3,
          predictions: [{ gameId: "g1", homeScore: 5, awayScore: 1, outcome: "correct" as const }],
          games: overview.games,
        },
      ],
    }
    await render(<ManagerHistory history={{ points: 0, weeks: [] }} pickem={pickem} />)

    const text = container.textContent ?? ""
    expect(text).toContain("Pick'em")
    expect(text).toContain("1 correct, 3 goals off")
    expect(text).toContain("Seals vs Yetis")
    expect(text).toContain("Correct winner")
  })

  it("shows each Week's stats in columns, with every Week closed", async () => {
    const week = { provisional: false, points: 20, selections: pageData.weeks[0].rows[0].selections }
    await render(
      <ManagerHistory
        history={{ points: 40, weeks: [{ ...week, id: "2026-10-31" }, { ...week, id: "2026-11-07" }] }}
        pickem={{ correct: 0, goalError: 0, weeks: [] }}
      />
    )

    const rows = [...container.querySelectorAll("details")]
    expect(rows.map((row) => [row.querySelector("summary")!.textContent, row.open])).toEqual([
      ["Week of Nov 720 points", false],
      ["Week of Oct 3120 points", false],
    ])
    const player = rows[0].querySelector('a[href="/player/ada-lovelace"]')!
    expect([...player.closest("tr")!.querySelectorAll("td")].map((cell) => cell.textContent)).toEqual(["2", "0", "0", "0", "0", "20"])
  })

  it("never says Lock in its empty state", async () => {
    await render(<ManagerHistory history={{ points: 0, weeks: [] }} pickem={{ correct: 0, goalError: 0, weeks: [] }} />)

    expect(container.textContent).not.toMatch(/lock/i)
  })
})

describe("CopyLink", () => {
  const writeText = vi.fn()
  const copyButton = () => [...container.querySelectorAll("button")].find((b) => b.textContent?.startsWith("Cop"))!
  const copy = () => act(async () => copyButton().click())

  beforeEach(() => {
    writeText.mockReset().mockResolvedValue(undefined)
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true })
  })
  afterEach(() => vi.restoreAllMocks())

  it("stops saying Copied once a new link replaces the copied one", async () => {
    await render(<CopyLink path="/fantasy/m/old" />)
    await copy()
    expect(copyButton().textContent).toBe("Copied")

    await render(<CopyLink path="/fantasy/m/new" />)

    expect(copyButton().textContent).toBe("Copy")
  })

  it("says so when the link couldn't be copied", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    writeText.mockRejectedValue(new Error("denied"))
    await render(<CopyLink path="/fantasy/m/abc" />)

    await copy()

    expect(copyButton().textContent).toBe("Copy")
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("copy it yourself")
  })
})

describe("unsaved picks on the Manager page", () => {
  const form = { ...formFixture(), weekIds: ["2026-11-07", "2026-11-14"] }
  const fetchMock = vi.fn()
  const tab = (name: string) => [...container.querySelectorAll('[role="tab"]')].find((t) => t.textContent === name)!
  const activate = (name: string) =>
    act(async () => {
      tab(name).dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, ctrlKey: false }))
    })
  const box = (team: string) => container.querySelector<HTMLInputElement>(`input[aria-label^="${team} score"]`)!
  const setScore = (team: string, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box(team), value)
      box(team).dispatchEvent(new Event("input", { bubbles: true }))
    })
  const saveButton = (name: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === name)!
  const otherWeek = () => container.querySelector<HTMLAnchorElement>('a[href="/fantasy/m/t?week=2026-11-14"]')!
  const leaveWeek = async () => {
    const stop = (event: Event) => event.preventDefault()
    window.addEventListener("click", stop)
    await act(async () => otherWeek().click())
    window.removeEventListener("click", stop)
  }
  /** Whether the browser would be asked to confirm a reload or closing the tab. */
  const unloadBlocked = () => {
    const event = new Event("beforeunload", { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  }
  const open = () => render(<ManagerPanel managerId={7} form={form} token="t" />)

  // An earlier block unstubs every global, which also removes the file's ResizeObserver.
  const realFetch = globalThis.fetch
  beforeEach(() => {
    fetchMock.mockReset()
    globalThis.fetch = fetchMock
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      unobserve() {}
      disconnect() {}
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    globalThis.fetch = realFetch
  })

  it("keeps them while switching tabs", async () => {
    await open()
    await activate("Predictions")
    await setScore("Seals", "5")

    await activate("Lineup")
    await activate("Predictions")

    expect(box("Seals").value).toBe("5")
  })

  it("asks before leaving the Week, even from the untouched tab", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false)
    await open()
    await activate("Predictions")
    await setScore("Seals", "5")
    await activate("Lineup")

    await leaveWeek()

    expect(confirm).toHaveBeenCalledWith("Discard your unsaved changes?")
  })

  it("starts another Week from its own saved picks, not the last Week's boxes", async () => {
    await open()
    await activate("Predictions")
    await setScore("Seals", "5")
    const nextWeek = { ...form, week: { ...form.week, id: "2026-11-14" }, predictions: [{ gameId: "g1", homeScore: 2, awayScore: 1 }] }

    await render(<ManagerPanel managerId={7} form={nextWeek} token="t" />)
    await activate("Predictions")

    expect(box("Seals").value).toBe("2")
    expect(unloadBlocked()).toBe(false)
  })

  it.each([
    ["Save Lineup", 200, 1],
    ["Save Predictions", 200, 1],
    ["Save Lineup", 500, 0],
    ["Save Predictions", 500, 0],
  ])("on %s answered with %d, refreshes the page %d times", async (button, status, times) => {
    refresh.mockClear()
    fetchMock.mockResolvedValue(new Response(JSON.stringify({}), { status }))
    await open()
    if (button === "Save Predictions") await activate("Predictions")

    await act(async () => saveButton(button).click())

    expect(refresh).toHaveBeenCalledTimes(times)
  })

  it("guards a reload or closing the tab only while something is unsaved", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ saved: true })))
    await open()
    expect(unloadBlocked()).toBe(false)
    await activate("Predictions")
    await setScore("Seals", "5")
    await setScore("Yetis", "3")
    expect(unloadBlocked()).toBe(true)

    await act(async () => saveButton("Save Predictions").click())

    expect(unloadBlocked()).toBe(false)
  })
})

describe("editing while a save is on its way", () => {
  const week = { id: "2026-11-07" }
  let finish: (response: Response) => void

  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => {
      finish = resolve
    })))
  })
  const realFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  const submit = () => act(async () => container.querySelector("form")!.requestSubmit())
  const respond = () => act(async () => finish(new Response(JSON.stringify({ saved: true }))))

  it("locks the Prediction boxes until the save finishes", async () => {
    await render(
      <PredictionsFormPanel overview={overview} saved={[{ gameId: "g1", homeScore: 4, awayScore: 1 }]} week={week} token="t" />
    )
    await submit()

    const inputs = [...container.querySelectorAll("input")]
    expect(inputs.every((input) => input.matches(":disabled"))).toBe(true)
    await respond()
    expect(inputs.some((input) => input.matches(":disabled"))).toBe(false)
  })

  it("locks the Lineup slots until the save finishes", async () => {
    await render(<LineupFormPanel form={formFixture()} token="t" />)
    await submit()

    const slot = container.querySelector('button[aria-label^="Skater 1"]')!
    expect(slot.matches(":disabled")).toBe(true)
    await respond()
    expect(slot.matches(":disabled")).toBe(false)
  })
})

describe("the Predictions form's score boxes", () => {
  const week = { id: "2026-11-07" }
  const box = (team: string) => container.querySelector<HTMLInputElement>(`input[aria-label^="${team} score"]`)!

  it("don't crash when a refresh adds a game to the Week", async () => {
    await render(<PredictionsFormPanel overview={overview} saved={[]} week={week} token="t" />)
    const added = { ...overview.games[0], id: "added", home: { slug: "owls", name: "Owls" }, away: { slug: "elks", name: "Elks" } }

    await render(<PredictionsFormPanel overview={{ ...overview, games: [...overview.games, added] }} saved={[]} week={week} token="t" />)

    expect(box("Owls").value).toBe("")
  })
})

describe("ManagerLinkSafeAnalytics", () => {
  it.each([
    ["/fantasy/m/secret-token", false],
    ["/fantasy", true],
    ["/fantasy/manager/7", true],
  ])("on %s, loads the analytics scripts: %s", async (path, loads) => {
    pathname.value = path
    await render(<SafeAnalytics />)

    expect(container.querySelector('[data-testid="analytics"]') !== null).toBe(loads)
    expect(container.querySelector('[data-testid="speed-insights"]') !== null).toBe(loads)
  })

  it("drops any event for a Manager Link, in case a script is already running", async () => {
    pathname.value = "/fantasy"
    await render(<SafeAnalytics />)

    for (const beforeSend of [sent.analytics!, sent.speed!]) {
      expect(beforeSend({ type: "pageview", url: "https://bash.fan/fantasy/m/secret-token?week=2026-11-07" })).toBeNull()
      const event = { type: "pageview", url: "https://bash.fan/fantasy/manager/7" }
      expect(beforeSend(event)).toBe(event)
    }
  })
})
