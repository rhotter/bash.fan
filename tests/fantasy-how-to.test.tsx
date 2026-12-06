// @vitest-environment jsdom
import { act, type ReactNode } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FantasyHowToPageView } from "@/components/fantasy/how-to-page-view"
import { HowToSheet } from "@/components/fantasy/how-to-sheet"
import { ManagerPanel } from "@/components/fantasy/manager-panel"
import { FantasyStandingsView } from "@/components/fantasy/standings"
import { DEFAULT_FANTASY_CONFIG, type FantasyConfig } from "@/lib/fantasy/config"
import {
  buildFantasyFaq,
  buildGoalieWorkedExample,
  buildSkaterWorkedExample,
  fantasyHowToHref,
  formatCloseClock,
  formatCloseSchedule,
  formatGameTypesSummary,
  formatLineupSummary,
  formatPoints,
  formatUsageCapSummary,
  PICKEM_WORKED_EXAMPLE,
} from "@/lib/fantasy/how-to"
import { rankPickem, scorePickem, type PickemGame } from "@/lib/fantasy/pickem"
import { scoreWeek } from "@/lib/fantasy/scoring"
import type { LineupForm } from "@/lib/fantasy/lineups"
import type { FantasyPageData } from "@/lib/fetch-fantasy"
import type { WeekOverview } from "@/lib/fantasy/week"

const mockedPathname = vi.hoisted(() => ({ value: "/fantasy" }))
vi.mock("@/lib/db", () => ({ db: {}, schema: {}, rawSql: vi.fn() }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => mockedPathname.value,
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
  mockedPathname.value = "/fantasy"
  window.history.replaceState(null, "", "/fantasy")
  container = document.createElement("div")
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const customConfig: FantasyConfig = {
  gameTypes: ["playoff", "championship"],
  lineup: { skaters: 4, goalies: 1, skaterBackups: 2, goalieBackups: 1 },
  usageCap: { skater: 2, goalie: null },
  weights: {
    skater: { goal: 12, assist: 4, ppg: 3, shg: 5, pim: -1 },
    goalie: { save: 0.5, goalAgainst: -4, win: 6, shutout: 15 },
  },
  lock: { dayOfWeek: 5, time: "11:30", timeZone: "America/Los_Angeles" },
  startsOn: null,
  endsOn: null,
}

const overview: WeekOverview = {
  weekId: "2026-11-07",
  games: [
    {
      id: "g1",
      home: { slug: "seals", name: "Seals" },
      away: { slug: "yetis", name: "Yetis" },
      startLabel: "Sat 9:00a",
      result: null,
    },
  ],
  byeTeams: [],
}

function makeManagerForm(config: FantasyConfig = DEFAULT_FANTASY_CONFIG, contest = "playoffs"): LineupForm {
  return {
    teamName: "Puck Norris",
    contest,
    overview,
    week: { id: "2026-11-07", lockAt: "2026-11-07T16:00:00.000Z", timeZone: config.lock.timeZone },
    noGames: false,
    status: "active",
    weekIds: ["2026-11-07"],
    closed: false,
    slots: config.lineup,
    config,
    players: [
      { id: 1, name: "Ada Lovelace", team: "Seals", teams: ["seals"], isGoalie: false, onBye: false, skaterUsesLeft: 3, goalieUsesLeft: null, goaliePointsPerGame: 0, skaterPointsPerGame: 8 },
      { id: 7, name: "Gus Goalie", team: "Seals", teams: ["seals"], isGoalie: true, onBye: false, skaterUsesLeft: null, goalieUsesLeft: 4, goaliePointsPerGame: 12, skaterPointsPerGame: 0 },
    ],
    defaultGoalieIds: [7],
    goalieSlotOptional: false,
    lineup: { skaters: [1], goalies: [7], skaterBackups: [], goalieBackups: [] },
    history: { points: 0, weeks: [] },
    predictions: [],
    pickemHistory: { correct: 0, goalError: 0, weeks: [] },
  }
}

const standingsData: FantasyPageData = {
  status: "active",
  config: customConfig,
  contest: "playoffs",
  contests: ["regular", "playoffs"],
  otherOpenContests: [],
  nextLockAt: "2026-11-21T16:00:00.000Z",
  timeZone: customConfig.lock.timeZone,
  openWeekId: "2026-11-14",
  overviews: { "2026-11-07": overview },
  weeks: [],
  season: { provisional: false, rows: [] },
  pickem: { weeks: [], season: { provisional: false, rows: [] } },
}

async function clickRadixTab(label: string, scope: ParentNode = document.body) {
  const trigger = [...scope.querySelectorAll<HTMLElement>('[role="tab"]')].find((el) => el.textContent?.trim() === label)
  expect(trigger).toBeTruthy()
  await act(async () => {
    trigger!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, ctrlKey: false }))
    trigger!.click()
  })
}

describe("lib/fantasy/how-to helpers", () => {
  it("formats closing schedules, weights, lineup summaries, and usage caps accurately", () => {
    expect(formatPoints(10)).toBe("+10")
    expect(formatPoints(-3)).toBe("-3")
    expect(formatPoints(0)).toBe("0")
    expect(formatCloseClock("08:00")).toBe("8:00 AM")
    expect(formatCloseClock("12:00")).toBe("12:00 PM")
    expect(formatCloseClock("00:00")).toBe("12:00 AM")
    expect(formatCloseClock("")).toBe("")
    expect(formatCloseSchedule(DEFAULT_FANTASY_CONFIG.lock)).toBe("Saturdays at 8:00 AM PT")
    expect(formatCloseSchedule(customConfig.lock)).toBe("Fridays at 11:30 AM PT")
    expect(formatLineupSummary(DEFAULT_FANTASY_CONFIG.lineup)).toBe(
      "3 Skaters + 1 Goalie (plus 1 Skater Backup & 1 Goalie Backup)"
    )
    expect(formatLineupSummary({ skaters: 3, goalies: 0, skaterBackups: 0, goalieBackups: 0 })).toBe("3 Skaters")
    expect(formatUsageCapSummary(DEFAULT_FANTASY_CONFIG)).toBe("3 skater uses, 4 goalie uses")
    expect(formatUsageCapSummary({ ...DEFAULT_FANTASY_CONFIG, usageCap: { skater: 1, goalie: 1 } })).toBe(
      "1 skater use, 1 goalie use"
    )
    expect(formatUsageCapSummary(customConfig)).toBe("2 skater uses, no goalie cap")
    expect(formatGameTypesSummary(["regular"])).toBe("Regular season")
    expect(formatGameTypesSummary(["playoff", "championship"])).toBe("Playoff and Championship")
    expect(fantasyHowToHref({ game: "fantasy" })).toBe("/fantasy/how-to")
    expect(fantasyHowToHref({ game: "pickem", contest: "playoffs" })).toBe("/fantasy/pickem/how-to?contest=playoffs")
  })

  it("matches scoreWeek() directly for worked skater & goalie examples across default and custom weights", () => {
    for (const cfg of [DEFAULT_FANTASY_CONFIG, customConfig]) {
      const scored = scoreWeek(
        { skaters: [1], goalies: [2], skaterBackups: [], goalieBackups: [] },
        {
          skater: [{ playerId: 1, gameId: "g1", goals: 2, assists: 1, ppg: 1, shg: 0, pim: 2, isSub: false }],
          goalie: [{ playerId: 2, gameId: "g1", saves: 22, goalsAgainst: 1, shutouts: 0, result: "W", isSub: false }],
        },
        [{ id: "g1", status: "final", isForfeit: false, hasBoxscore: true }],
        cfg
      )
      const skaterPts = scored.selections.find((s) => s.kind === "skater")!.points
      const goaliePts = scored.selections.find((s) => s.kind === "goalie")!.points
      expect(buildSkaterWorkedExample(cfg.weights.skater).total).toBe(skaterPts)
      expect(buildGoalieWorkedExample(cfg.weights.goalie).total).toBe(goaliePts)
    }
  })

  it("matches scorePickem() and rankPickem() for the worked example, adapts FAQ for 0-goalie/0-backup configs, and avoids lock/deadline copy", () => {
    const games: PickemGame[] = PICKEM_WORKED_EXAMPLE.games.map((g, i) => ({
      id: `g${i + 1}`,
      status: "final",
      isForfeit: false,
      hasBoxscore: true,
      awayScore: g.actualAway,
      homeScore: g.actualHome,
    }))
    const predsA = PICKEM_WORKED_EXAMPLE.games.flatMap((g, i) =>
      g.managerA ? [{ gameId: `g${i + 1}`, awayScore: g.managerA.away, homeScore: g.managerA.home }] : []
    )
    const predsB = PICKEM_WORKED_EXAMPLE.games.flatMap((g, i) =>
      g.managerB ? [{ gameId: `g${i + 1}`, awayScore: g.managerB.away, homeScore: g.managerB.home }] : []
    )
    const resultA = scorePickem(games, predsA)
    const resultB = scorePickem(games, predsB)
    expect({ correct: resultA.correct, goalError: resultA.goalError }).toEqual(PICKEM_WORKED_EXAMPLE.managerATotal)
    expect({ correct: resultB.correct, goalError: resultB.goalError }).toEqual(PICKEM_WORKED_EXAMPLE.managerBTotal)
    const ranked = rankPickem([
      { name: "B", ...resultB },
      { name: "A", ...resultA },
    ])
    expect(ranked.map((r) => [r.name, r.rank])).toEqual([
      ["A", 1],
      ["B", 2],
    ])

    const skaterOnlyFaq = buildFantasyFaq({
      ...DEFAULT_FANTASY_CONFIG,
      lineup: { skaters: 3, goalies: 0, skaterBackups: 0, goalieBackups: 0 },
      usageCap: { skater: null, goalie: null },
    })
    expect(skaterOnlyFaq.find((item) => item.id === "backup-activation")).toBeUndefined()
    expect(skaterOnlyFaq.map((i) => i.answer).join(" ")).not.toContain("Goalie Backup")

    const faqText = buildFantasyFaq(DEFAULT_FANTASY_CONFIG)
      .map((item) => `${item.question} ${item.answer}`)
      .join(" ")
    expect(faqText).not.toMatch(/\block\b|\bdeadline\b/i)
  })
})

describe("HowToSheet overlay", () => {
  it("opens to the requested tab, displays live config weights, and never uses lock/deadline copy", async () => {
    await render(<HowToSheet config={customConfig} contest="playoffs" defaultSection="fantasy" />)

    const trigger = container.querySelector<HTMLButtonElement>("button")!
    expect(trigger.type).toBe("button")
    await act(async () => trigger.click())

    const sheet = document.body.querySelector('[data-slot="sheet-content"]')!
    expect(sheet).toBeTruthy()
    expect(sheet.textContent).toContain("Fridays at 11:30 AM PT")
    expect(sheet.textContent).toContain("+12")
    expect(sheet.textContent).toContain("Playoffs")
    expect(sheet.textContent).not.toMatch(/\block\b|\bdeadline\b/i)

    // Switch to Pick'em tab inside the sheet and verify full-guide link updates to Pick'em
    await clickRadixTab("Pick'em", sheet)
    expect(sheet.textContent).toContain("Goal error tiebreaker formula")
    expect(sheet.textContent).toContain("Puck Norris")
    expect(sheet.querySelector('a[href="/fantasy/pickem/how-to?contest=playoffs"]')).toBeTruthy()
    expect(sheet.textContent).not.toMatch(/\block\b|\bdeadline\b/i)

    // Switch to FAQ tab and verify native <details> accessibility rules (h3 under SheetTitle h2, no headings in <summary>, non-exclusive)
    await clickRadixTab("FAQ", sheet)
    expect(sheet.querySelector("h3")?.textContent).toBe("Frequently asked questions")
    const details = [...sheet.querySelectorAll("details")]
    expect(details.length).toBeGreaterThan(5)
    for (const item of details) {
      expect(item.hasAttribute("name")).toBe(false)
      expect(item.querySelector("summary h1, summary h2, summary h3, summary h4")).toBeNull()
    }
    expect(sheet.textContent).not.toMatch(/\block\b|\bdeadline\b/i)
  })
})

describe("FantasyHowToPageView", () => {
  it("renders Fantasy and Pick'em guides, switches tabs with replaceState, and avoids lock/deadline copy", async () => {
    const replace = vi.spyOn(window.history, "replaceState")
    await render(
      <FantasyHowToPageView
        initialGame="fantasy"
        data={{
          config: customConfig,
          contest: "playoffs",
          multipleContests: true,
          registrationOpen: true,
          hasLiveContest: true,
        }}
      />
    )

    expect(container.querySelector("h1")?.textContent).toBe("How BASH Fantasy works")
    expect(container.textContent).toContain("Playoffs contest rules")
    expect(container.textContent).toContain("Fridays at 11:30 AM PT")
    expect(container.querySelector('a[href="/fantasy/register?contest=playoffs"]')).toBeTruthy()
    expect(container.textContent).not.toMatch(/\block\b|\bdeadline\b/i)

    // Switch to Pick'em tab
    await clickRadixTab("Pick'em", container)
    expect(container.querySelector("h1")?.textContent).toBe("How BASH Pick'em works")
    expect(replace).toHaveBeenLastCalledWith(null, "", "/fantasy/pickem/how-to?contest=playoffs")
    expect(container.textContent).toContain("Worked Pick'em tiebreaker example")
    expect(container.textContent).not.toMatch(/\block\b|\bdeadline\b/i)
    replace.mockRestore()
  })

  it("keeps Fantasy Lineup selected when switching from /fantasy/pickem/how-to as Next syncs usePathname", async () => {
    mockedPathname.value = "/fantasy/pickem/how-to"
    window.history.replaceState(null, "", "/fantasy/pickem/how-to")
    const data = {
      config: customConfig,
      contest: "playoffs",
      multipleContests: true,
      registrationOpen: true,
      hasLiveContest: true,
    }
    await render(<FantasyHowToPageView initialGame="pickem" data={data} />)
    expect(container.querySelector("h1")?.textContent).toBe("How BASH Pick'em works")

    // Clicking Fantasy Lineup updates the URL to /fantasy/how-to; simulate Next syncing replaceState into usePathname
    // while the mount-time initialGame prop remains "pickem".
    await clickRadixTab("Fantasy Lineup", container)
    expect(window.location.pathname).toBe("/fantasy/how-to")
    mockedPathname.value = window.location.pathname
    await render(<FantasyHowToPageView initialGame="pickem" data={data} />)

    expect(container.querySelector("h1")?.textContent).toBe("How BASH Fantasy works")
    expect(document.title).toBe("How Fantasy Works")
  })

  it("preserves Pick'em when landing directly on /fantasy/how-to?tab=pickem", async () => {
    mockedPathname.value = "/fantasy/how-to"
    window.history.replaceState(null, "", "/fantasy/how-to?tab=pickem")
    await render(
      <FantasyHowToPageView
        initialGame="pickem"
        data={{
          config: customConfig,
          contest: null,
          multipleContests: false,
          registrationOpen: false,
          hasLiveContest: false,
        }}
      />
    )
    expect(container.querySelector("h1")?.textContent).toBe("How BASH Pick'em works")
  })
})

describe("In-context overlays on existing Fantasy views", () => {
  it("opens the context-aware HowToSheet on FantasyStandingsView for both Fantasy and Pick'em tabs", async () => {
    await render(<FantasyStandingsView data={standingsData} view={{ tab: "pickem", weekId: "2026-11-07", contest: "playoffs" }} />)

    const trigger = [...container.querySelectorAll("button")].find((btn) => btn.textContent?.includes("How it works"))!
    await act(async () => trigger.click())

    const sheet = document.body.querySelector('[data-slot="sheet-content"]')!
    // Opened from Pick'em tab → defaults directly to Pick'em rules
    expect(sheet.textContent).toContain("Worked Pick'em tiebreaker example")
  })

  it("opens the rules overlay on ManagerPanel without losing unsaved Predictions or triggering confirmLeave", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(false)
    await render(<ManagerPanel form={makeManagerForm(customConfig)} token="secret-token" managerId={7} />)

    // Switch to Predictions tab and type an unsaved score
    await clickRadixTab("Predictions", container)
    const inputs = [...container.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]')]
    expect(inputs.length).toBeGreaterThanOrEqual(2)
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!
      setter.call(inputs[0], "4")
      inputs[0].dispatchEvent(new Event("input", { bubbles: true }))
      inputs[0].dispatchEvent(new Event("change", { bubbles: true }))
    })
    expect(inputs[0].value).toBe("4")

    // Open the in-context Pick'em rules overlay from the Predictions tab
    const rulesBtn = [...container.querySelectorAll("button")].find((btn) => btn.textContent?.includes("How Pick'em works"))!
    await act(async () => rulesBtn.click())

    const sheet = document.body.querySelector('[data-slot="sheet-content"]')!
    expect(sheet).toBeTruthy()
    expect(sheet.textContent).toContain("Goal error tiebreaker formula")
    // Full guide and Playoff Odds links both open in a new tab (with contest preserved) so unsaved changes aren't navigated away from
    const fullGuideLink = sheet.querySelector<HTMLAnchorElement>('a[href="/fantasy/pickem/how-to?contest=playoffs"]')
    expect(fullGuideLink?.getAttribute("target")).toBe("_blank")
    expect(fullGuideLink?.getAttribute("rel")).toContain("noopener")
    const oddsLink = sheet.querySelector<HTMLAnchorElement>('a[href="/playoff-odds"]')
    expect(oddsLink?.getAttribute("target")).toBe("_blank")
    expect(oddsLink?.getAttribute("rel")).toContain("noopener")

    // Unsaved score is still intact and window.confirm was never called
    expect(inputs[0].value).toBe("4")
    expect(confirmSpy).not.toHaveBeenCalled()
    confirmSpy.mockRestore()
  })
})
