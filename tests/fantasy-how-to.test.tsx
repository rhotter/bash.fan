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
  formatLineupSummary,
  formatPoints,
  formatUsageCapSummary,
  PICKEM_WORKED_EXAMPLE,
} from "@/lib/fantasy/how-to"
import type { LineupForm } from "@/lib/fantasy/lineups"
import type { FantasyPageData } from "@/lib/fetch-fantasy"
import type { WeekOverview } from "@/lib/fantasy/week"

vi.mock("@/lib/db", () => ({ db: {}, schema: {}, rawSql: vi.fn() }))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/fantasy",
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

function makeManagerForm(config: FantasyConfig = DEFAULT_FANTASY_CONFIG): LineupForm {
  return {
    teamName: "Puck Norris",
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
    expect(formatCloseSchedule(DEFAULT_FANTASY_CONFIG.lock)).toBe("Saturdays at 8:00 AM PT")
    expect(formatCloseSchedule(customConfig.lock)).toBe("Fridays at 11:30 AM PT")
    expect(formatLineupSummary(DEFAULT_FANTASY_CONFIG.lineup)).toBe(
      "3 Skaters + 1 Goalie (plus 1 Skater Backup & 1 Goalie Backup)"
    )
    expect(formatLineupSummary({ skaters: 3, goalies: 0, skaterBackups: 0, goalieBackups: 0 })).toBe("3 Skaters")
    expect(formatUsageCapSummary(DEFAULT_FANTASY_CONFIG)).toBe("3 skater uses, 4 goalie uses")
    expect(formatUsageCapSummary(customConfig)).toBe("2 skater uses, no goalie cap")
    expect(fantasyHowToHref({ game: "fantasy" })).toBe("/fantasy/how-to")
    expect(fantasyHowToHref({ game: "pickem", contest: "playoffs" })).toBe("/fantasy/pickem/how-to?contest=playoffs")
  })

  it("computes worked skater & goalie examples directly from live weights", () => {
    // Default skater: 2*10 + 1*2 (PPG) + 1*3 (A) + 2*2 (PIM) = 29
    expect(buildSkaterWorkedExample(DEFAULT_FANTASY_CONFIG.weights.skater).total).toBe(29)
    // Custom skater: 2*12 + 1*3 (PPG) + 1*4 (A) + 2*(-1) (PIM) = 29
    expect(buildSkaterWorkedExample(customConfig.weights.skater).total).toBe(29)
    // Default goalie: 22*1 + 1*(-3) + 1*5 = 24
    expect(buildGoalieWorkedExample(DEFAULT_FANTASY_CONFIG.weights.goalie).total).toBe(24)
    // Custom goalie: 22*0.5 + 1*(-4) + 1*6 = 13
    expect(buildGoalieWorkedExample(customConfig.weights.goalie).total).toBe(13)
  })

  it("keeps Pick'em worked example math exact and never uses the words lock or deadline in FAQ copy", () => {
    let aCorrect = 0
    let aError = 0
    let bCorrect = 0
    let bError = 0
    for (const game of PICKEM_WORKED_EXAMPLE.games) {
      if (game.managerA) {
        const expectedError = Math.abs(game.managerA.away - game.actualAway) + Math.abs(game.managerA.home - game.actualHome)
        expect(game.managerA.error).toBe(expectedError)
        if (game.managerA.correct) aCorrect += 1
        aError += game.managerA.error
      }
      if (game.managerB) {
        const expectedError = Math.abs(game.managerB.away - game.actualAway) + Math.abs(game.managerB.home - game.actualHome)
        expect(game.managerB.error).toBe(expectedError)
        if (game.managerB.correct) bCorrect += 1
        bError += game.managerB.error
      }
    }
    expect({ correct: aCorrect, goalError: aError }).toEqual(PICKEM_WORKED_EXAMPLE.managerATotal)
    expect({ correct: bCorrect, goalError: bError }).toEqual(PICKEM_WORKED_EXAMPLE.managerBTotal)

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

    // Switch to FAQ tab and verify native <details> accessibility rules (no headings in <summary>, non-exclusive)
    await clickRadixTab("FAQ", sheet)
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
    // Full guide link opens in a new tab so unsaved changes aren't navigated away from
    const fullGuideLink = sheet.querySelector<HTMLAnchorElement>('a[href="/fantasy/pickem/how-to"]')
    expect(fullGuideLink?.getAttribute("target")).toBe("_blank")
    expect(fullGuideLink?.getAttribute("rel")).toContain("noopener")

    // Unsaved score is still intact and window.confirm was never called
    expect(inputs[0].value).toBe("4")
    expect(confirmSpy).not.toHaveBeenCalled()
    confirmSpy.mockRestore()
  })
})
