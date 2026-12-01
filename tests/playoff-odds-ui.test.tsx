// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { computePlayoffOdds } from "@/lib/playoff-odds"
import { BigGamesSection } from "@/components/big-games-section"
import { PlayoffOddsMethodology } from "@/components/playoff-odds-methodology"
import PlayoffOddCalculationsPage from "@/app/about/playoff-odd-calculations/page"
import { PlayoffOddsTable } from "@/components/playoff-odds-table"
import { PlayoffOddsView } from "@/components/playoff-odds-view"
import { computeExportAsOfLabel } from "@/components/playoff-odds-wheel"
import { StandingsContent } from "@/components/standings-content"
import { TeamOddsPanel } from "@/components/team-odds-panel"
import { GET as getPlayoffOddsApi } from "@/app/api/bash/playoff-odds/route"
import { generateMetadata as generatePlayoffOddsMetadata } from "@/app/playoff-odds/page"
import { generateMetadata as generateStandingsMetadata } from "@/app/standings/page"
import type { BigGameImpact, BigGameOutcomeCell, PlayoffOddsSnapshot, PlayoffSimGame } from "@/lib/playoff-odds-types"
import type { BashGame, Standing } from "@/app/api/bash/route"

const mockFetchPlayoffOddsPageData = vi.hoisted(() => vi.fn())
const mockGetSeasonById = vi.hoisted(() => vi.fn())
const mockGetCurrentSeason = vi.hoisted(() => vi.fn())
const searchParamsState = vi.hoisted(() => ({
  season: "bash-2026-2027",
  view: null as string | null,
  team: null as string | null,
  mode: null as string | null,
  chart: null as string | null,
}))

vi.mock("@/lib/cached-page-data", () => ({
  fetchPlayoffOddsPageData: (...args: unknown[]) => mockFetchPlayoffOddsPageData(...args),
}))

vi.mock("@/lib/seasons", () => ({
  getSeasonById: (...args: unknown[]) => mockGetSeasonById(...args),
  getCurrentSeason: (...args: unknown[]) => mockGetCurrentSeason(...args),
}))

vi.mock("next/navigation", () => ({
  useSearchParams: () => {
    const params = new URLSearchParams()
    if (searchParamsState.season) params.set("season", searchParamsState.season)
    if (searchParamsState.view) params.set("view", searchParamsState.view)
    if (searchParamsState.team) params.set("team", searchParamsState.team)
    if (searchParamsState.mode) params.set("mode", searchParamsState.mode)
    if (searchParamsState.chart) params.set("chart", searchParamsState.chart)
    return params
  },
  useRouter: () => ({ replace: vi.fn(), prefetch: vi.fn() }),
}))

vi.mock("@/components/team-logo", () => ({
  TeamLogo: () => null,
}))

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="recharts-mock">{children}</div>
  ),
  LineChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Line: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
  ReferenceLine: () => null,
}))

const sampleSimGames: PlayoffSimGame[] = [
  { id: "g1", date: "2026-10-10", time: "9:00am", location: "The Lick", awaySlug: "kings", awayName: "Kings", homeSlug: "seals", homeName: "Seals", awayScore: 5, homeScore: 2, status: "final", isOvertime: false, hasShootout: false, isForfeit: false },
  { id: "g2", date: "2026-10-10", time: "11:00am", location: "The Lick", awaySlug: "yetis", awayName: "Yetis", homeSlug: "loons", homeName: "Loons", awayScore: 4, homeScore: 3, status: "final", isOvertime: true, hasShootout: false, isForfeit: false },
  { id: "g3", date: "2026-10-17", time: "9:00am", location: "The Lick", awaySlug: "seals", awayName: "Seals", homeSlug: "yetis", homeName: "Yetis", awayScore: 2, homeScore: 4, status: "final", isOvertime: false, hasShootout: false, isForfeit: false },
  { id: "g4", date: "2026-10-17", time: "11:00am", location: "The Lick", awaySlug: "loons", awayName: "Loons", homeSlug: "kings", homeName: "Kings", awayScore: 3, homeScore: 5, status: "final", isOvertime: false, hasShootout: false, isForfeit: false },
  { id: "g5", date: "2026-10-24", time: "9:00am", location: "The Lick", awaySlug: "seals", awayName: "Seals", homeSlug: "loons", homeName: "Loons", awayScore: null, homeScore: null, status: "upcoming", isOvertime: false, hasShootout: false, isForfeit: false },
  { id: "g6", date: "2026-10-24", time: "11:00am", location: "The Lick", awaySlug: "kings", awayName: "Kings", homeSlug: "yetis", homeName: "Yetis", awayScore: null, homeScore: null, status: "upcoming", isOvertime: false, hasShootout: false, isForfeit: false },
  { id: "g7", date: "2026-10-31", time: "9:00am", location: "The Lick", awaySlug: "seals", awayName: "Seals", homeSlug: "kings", homeName: "Kings", awayScore: null, homeScore: null, status: "upcoming", isOvertime: false, hasShootout: false, isForfeit: false },
  { id: "g8", date: "2026-10-31", time: "11:00am", location: "The Lick", awaySlug: "loons", awayName: "Loons", homeSlug: "yetis", homeName: "Yetis", awayScore: null, homeScore: null, status: "upcoming", isOvertime: false, hasShootout: false, isForfeit: false },
]

const sampleSnapshot = computePlayoffOdds({
  seasonId: "bash-2026-2027",
  seasonName: "BASH 2026-2027",
  seasonType: "fall",
  seasonStatus: "active",
  configuredPlayoffTeams: 2,
  games: sampleSimGames,
  mode: "weighted",
  iterations: 5_000,
})

describe("GET /api/bash/playoff-odds", () => {
  beforeEach(() => {
    mockFetchPlayoffOddsPageData.mockReset()
    mockGetSeasonById.mockReset()
    mockGetCurrentSeason.mockReset()
    mockGetCurrentSeason.mockResolvedValue({
      id: "bash-2026-2027",
      name: "BASH 2026-2027",
      seasonType: "fall",
      status: "active",
      playoffTeams: 5,
    })
  })

  it("rejects season=all, invalid mode (400), and unknown season (404 without computing)", async () => {
    const resAll = await getPlayoffOddsApi(
      new Request("http://localhost/api/bash/playoff-odds?season=all")
    )
    expect(resAll.status).toBe(400)

    const resBadMode = await getPlayoffOddsApi(
      new Request("http://localhost/api/bash/playoff-odds?season=bash-2026-2027&mode=bogus")
    )
    expect(resBadMode.status).toBe(400)

    mockGetSeasonById.mockResolvedValueOnce(undefined)
    const resUnknown = await getPlayoffOddsApi(
      new Request("http://localhost/api/bash/playoff-odds?season=arbitrary-dos-probe")
    )
    expect(resUnknown.status).toBe(404)
    expect(mockFetchPlayoffOddsPageData).not.toHaveBeenCalled()
  })

  it("returns cached playoff odds snapshot JSON with appropriate Cache-Control header", async () => {
    mockGetSeasonById.mockResolvedValueOnce({
      id: "bash-2026-2027",
      name: "BASH 2026-2027",
      seasonType: "fall",
      status: "active",
      playoffTeams: 5,
    })
    mockFetchPlayoffOddsPageData.mockResolvedValueOnce(sampleSnapshot)
    const res = await getPlayoffOddsApi(
      new Request("http://localhost/api/bash/playoff-odds?season=bash-2026-2027&mode=weighted")
    )
    expect(res.status).toBe(200)
    expect(res.headers.get("Cache-Control")).toContain("s-maxage=60")
    const body = await res.json()
    expect(body.seasonId).toBe("bash-2026-2027")
    expect(body.teams).toHaveLength(4)

    // Completed season gets longer 3600s edge cache
    mockGetSeasonById.mockResolvedValueOnce({
      id: "2018-2019",
      name: "Fall 2018-19",
      seasonType: "fall",
      status: "completed",
      playoffTeams: 5,
    })
    mockFetchPlayoffOddsPageData.mockResolvedValueOnce({
      ...sampleSnapshot,
      seasonId: "2018-2019",
      seasonStatus: "completed",
    })
    const resDone = await getPlayoffOddsApi(
      new Request("http://localhost/api/bash/playoff-odds?season=2018-2019")
    )
    expect(resDone.status).toBe(200)
    expect(resDone.headers.get("Cache-Control")).toContain("s-maxage=3600")

    // Accepts mode=full_strength and passes it to fetchPlayoffOddsPageData
    mockGetSeasonById.mockResolvedValueOnce({
      id: "bash-2026-2027",
      name: "BASH 2026-2027",
      seasonType: "fall",
      status: "active",
      playoffTeams: 5,
    })
    mockFetchPlayoffOddsPageData.mockResolvedValueOnce({
      ...sampleSnapshot,
      mode: "full_strength",
    })
    const resFullStr = await getPlayoffOddsApi(
      new Request("http://localhost/api/bash/playoff-odds?season=bash-2026-2027&mode=full_strength")
    )
    expect(resFullStr.status).toBe(200)
    expect(mockFetchPlayoffOddsPageData).toHaveBeenLastCalledWith("bash-2026-2027", "full_strength")
    const fullBody = await resFullStr.json()
    expect(fullBody.mode).toBe("full_strength")
  })
})

describe("PlayoffOddsView & StandingsContent Integration", () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(() => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    searchParamsState.season = "bash-2026-2027"
    searchParamsState.view = null
    searchParamsState.team = null
    searchParamsState.mode = null
    searchParamsState.chart = null
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
  })

  it("renders Playoff Odds table, expands team breakdown, and runs live What-If scenario", async () => {
    await act(async () => {
      root.render(
        <PlayoffOddsView season="bash-2026-2027" initialData={sampleSnapshot} />
      )
    })

    // Signature sections present in "All teams" view (SCS-style trend charts + odds table + this week's games)
    expect(container.textContent).toContain("BASH 2026-2027 playoff odds")
    expect(container.textContent).toContain("We ran 5k simulations for 4 different models.")
    expect(container.textContent).toContain("BASH Weighted: Goal-based team strength calibrated on 2,100+ past BASH games")
    expect(container.textContent).toContain("Chance will make playoffs")
    expect(container.textContent).toContain("Chance to make playoffs")
    expect(container.textContent).toContain("This week's games")
    expect(container.textContent).toContain("Kings")
    expect(container.textContent).toContain("Seals")
    expect(container.textContent).toContain("How playoff odds are calculated")
    const fullMethodologyLink = container.querySelector('a[href="/about/playoff-odd-calculations"]')
    expect(fullMethodologyLink).toBeTruthy()
    expect(fullMethodologyLink?.textContent).toContain("See our full methodology here")

    // Odds table rows no longer carry a chevron expand button
    expect(container.querySelector('button[aria-label="Show Seals breakdown"]')).toBeNull()

    // Pick "Seals" from the Teams selector (desktop button row) to open the team view
    const teamsGroup = container.querySelector('[role="group"][aria-label="Teams"]') as HTMLElement
    expect(teamsGroup).toBeTruthy()
    const sealsBtn = Array.from(teamsGroup.querySelectorAll("button")).find(
      (b) => b.textContent === "Seals"
    ) as HTMLButtonElement
    await act(async () => {
      sealsBtn.click()
    })
    expect(sealsBtn.getAttribute("aria-pressed")).toBe("true")
    expect(container.textContent).toContain("Finish scenarios")
    // League overview (charts + odds table) is replaced by the team view
    expect(container.textContent).not.toContain("Chance will make playoffs")
    expect(container.textContent).not.toContain("Chance to make playoffs & finish at each seed")
    // Season header stays visible in team view
    expect(container.textContent).toContain("BASH 2026-2027 playoff odds")
    // This week's games is locked to Seals (no in-section team dropdown)
    expect(container.querySelector("#big-games-team-filter")).toBeNull()

    // Mobile select stays in sync
    const mobileSelect = container.querySelector('select[aria-label="Team"]') as HTMLSelectElement
    expect(mobileSelect.value).toBe("seals")

    // Return to "All teams"
    const allTeamsBtn = Array.from(teamsGroup.querySelectorAll("button")).find(
      (b) => b.textContent === "All teams"
    ) as HTMLButtonElement
    await act(async () => {
      allTeamsBtn.click()
    })
    expect(container.textContent).not.toContain("Finish scenarios")
    expect(container.textContent).toContain("Chance will make playoffs")

    // Tapping a table row also opens that team's view
    const sealsRowBtn = container.querySelector('button[aria-label="View Seals playoff outlook"]') as HTMLButtonElement
    expect(sealsRowBtn).toBeTruthy()
    await act(async () => {
      sealsRowBtn.click()
    })
    expect(container.textContent).toContain("Finish scenarios")

    // Selecting "All teams" in the team filter closes the team view
    await act(async () => {
      allTeamsBtn.click()
    })
    expect(container.textContent).not.toContain("Finish scenarios")

    // Trigger live What-If pick on an upcoming game
    const pickBtn = container.querySelector('button[title*="in What-If mode"]') as HTMLButtonElement
    expect(pickBtn).toBeTruthy()
    await act(async () => {
      pickBtn.click()
    })
    expect(container.textContent).toContain("What-If scenario active")
    expect(container.textContent).toContain("1 game locked")
    expect(container.textContent).toContain("Dashed segment shows active What-If scenario.")

    // Switching to a team view while What-If is active shows Current vs What-if summary and chart indicator
    await act(async () => {
      sealsBtn.click()
    })
    expect(container.textContent).toContain("(with What-If)")
    expect(container.textContent).toContain("Current:")
    expect(container.textContent).toContain("What-if:")

    // Reset What-If picks
    const resetBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("Reset What-If")
    ) as HTMLButtonElement
    expect(resetBtn).toBeTruthy()
    await act(async () => {
      resetBtn.click()
    })
    expect(container.textContent).not.toContain("What-If scenario active")
  })

  it("switches to Playoff Odds tab inside StandingsContent and updates URL with replaceState", async () => {
    const replaceSpy = vi.spyOn(window.history, "replaceState").mockImplementation(() => {})
    const mockStandings: Standing[] = [
      { team: "Kings", slug: "kings", gp: 2, w: 2, otw: 0, otl: 0, l: 0, gf: 10, ga: 5, gd: 5, pts: 6 },
      { team: "Seals", slug: "seals", gp: 2, w: 0, otw: 0, otl: 0, l: 2, gf: 4, ga: 9, gd: -5, pts: 0 },
    ]
    const mockGames: BashGame[] = []

    await act(async () => {
      root.render(
        <StandingsContent
          initialData={{ games: mockGames, standings: mockStandings, lastUpdated: new Date().toISOString() }}
          initialPlayoffOdds={sampleSnapshot}
        />
      )
    })

    const oddsTab = container.querySelector("#standings-tab-odds") as HTMLButtonElement
    expect(oddsTab).toBeTruthy()
    expect(oddsTab.getAttribute("aria-selected")).toBe("false")

    await act(async () => {
      oddsTab.click()
    })

    expect(oddsTab.getAttribute("aria-selected")).toBe("true")
    expect(replaceSpy).toHaveBeenCalled()
    const lastUrl = String(replaceSpy.mock.calls.at(-1)?.[2] ?? "")
    expect(lastUrl).toContain("view=odds")
    expect(lastUrl).toContain("season=bash-2026-2027")
    expect(container.textContent).toContain("This week's games")

    replaceSpy.mockRestore()
  })

  it("resets table sort, chart metric, and team filter cleanly when switching between Fall and Summer seasons", async () => {
    const summerSnapshot = computePlayoffOdds({
      seasonId: "2026-summer",
      seasonName: "Summer 2026",
      seasonType: "summer",
      seasonStatus: "active",
      configuredPlayoffTeams: 4,
      games: sampleSimGames.map((g) => ({
        ...g,
        awaySlug: g.awaySlug === "seals" ? "sharks" : g.awaySlug,
        awayName: g.awaySlug === "seals" ? "Sharks" : g.awayName,
        homeSlug: g.homeSlug === "seals" ? "sharks" : g.homeSlug,
        homeName: g.homeSlug === "seals" ? "Sharks" : g.homeName,
      })),
      mode: "weighted",
      iterations: 2_000,
    })

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input)
      const payload = url.includes("2026-summer") ? summerSnapshot : sampleSnapshot
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    })

    try {
      // Start in Fall "All teams" view, then open the Seals team view
      await act(async () => {
        root.render(
          <PlayoffOddsView season="bash-2026-2027" initialTeam="seals" initialData={sampleSnapshot} />
        )
      })
      expect(container.textContent).toContain("Finish scenarios")

      // Switch to Summer (where "seals" does not exist and all teams qualify): falls back to All teams
      await act(async () => {
        root.render(<PlayoffOddsView season="2026-summer" initialTeam="seals" initialData={summerSnapshot} />)
      })
      expect(container.textContent).not.toContain("Finish scenarios")
      expect(container.textContent).toContain("Summer 2026 playoff odds")
      const mobileTeamSelect = container.querySelector('select[aria-label="Team"]') as HTMLSelectElement
      expect(mobileTeamSelect.value).toBe("all")

      // Summer "#1 %" header must sort independently from "Avg" (no duplicate aria-sort)
      const sortedHeaders = Array.from(container.querySelectorAll('th[aria-sort]:not([aria-sort="none"])'))
      expect(sortedHeaders).toHaveLength(1)

      // League trend chart switches its second chart to "Projected seed" when every team qualifies
      expect(container.textContent).toContain("Projected seed")
      expect(container.textContent).toContain("Points vs. .500 pace (1.5/GP)")
      expect(container.textContent).not.toContain("Chance will make playoffs")

      // Open Kings team view in Fall, then switch to Summer: TeamOddsPanel must fall back
      // from the hidden "Playoff %" tab to the "Avg seed" tab
      await act(async () => {
        root.render(
          <PlayoffOddsView season="bash-2026-2027" initialTeam="kings" initialData={sampleSnapshot} />
        )
      })
      await act(async () => {
        root.render(<PlayoffOddsView season="2026-summer" initialTeam="kings" initialData={summerSnapshot} />)
      })
      const activeChartTab = container.querySelector(
        '[aria-label="Trajectory chart metric"] [role="tab"][aria-selected="true"]'
      )
      expect(activeChartTab?.textContent).toBe("Avg seed")
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it("surfaces ErrorNotice when a mode switch fetch fails instead of hiding behind stale keepPreviousData", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "Mode fetch failed" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      })
    )

    try {
      await act(async () => {
        root.render(<PlayoffOddsView season="bash-2026-2027" initialData={sampleSnapshot} />)
      })

      const modelSelect = container.querySelector("#playoff-odds-stats-model") as HTMLSelectElement
      expect(modelSelect).toBeTruthy()
      expect(container.textContent).toContain("BASH Weighted:")

      await act(async () => {
        modelSelect.value = "50_50"
        modelSelect.dispatchEvent(new Event("change", { bubbles: true }))
      })
      // Allow SWR promise rejection to flush
      await act(async () => {
        await new Promise<void>((r) => { setTimeout(r, 20) })
      })

      const alert = container.querySelector('[role="alert"]')
      expect(alert).toBeTruthy()
      expect(alert?.textContent).toContain("The request couldn't finish")

      // Stats Model dropdown must remain mounted so user can recover by switching back to Weighted
      const recoverSelect = container.querySelector("#playoff-odds-stats-model") as HTMLSelectElement
      expect(recoverSelect).toBeTruthy()
      expect(recoverSelect.value).toBe("50_50")
      expect(container.textContent).toContain("50/50:")

      await act(async () => {
        recoverSelect.value = "weighted"
        recoverSelect.dispatchEvent(new Event("change", { bubbles: true }))
      })
      expect(container.querySelector('[role="alert"]')).toBeNull()
      expect(container.textContent).toContain("Chance to make playoffs")
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it("prefers fresh SSR fallback when returning from a past season to default Current Season (season=undefined)", async () => {
    const pastSnapshot = computePlayoffOdds({
      seasonId: "2024-2025",
      seasonName: "Fall 2024-25",
      seasonType: "fall",
      seasonStatus: "completed",
      configuredPlayoffTeams: 2,
      games: sampleSimGames.map((g) => ({ ...g, status: "final", awayScore: 3, homeScore: 2 })),
      mode: "weighted",
      iterations: 1_000,
    })

    // Hold fetch open so SWR relies on keepPreviousData vs fresh matchingFallback
    let resolveFetch!: (res: Response) => void
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
      () => new Promise<Response>((res) => { resolveFetch = res })
    )

    try {
      await act(async () => {
        root.render(<PlayoffOddsView season="2024-2025" initialData={pastSnapshot} />)
      })
      expect(container.textContent).toContain("Fall 2024-25")

      // Return to default Current Season (season=undefined) with fresh SSR initialData
      await act(async () => {
        root.render(<PlayoffOddsView season={undefined} initialData={sampleSnapshot} />)
      })
      expect(container.textContent).toContain("BASH 2026-2027")
      expect(container.textContent).not.toContain("Fall 2024-25")

      resolveFetch?.(
        new Response(JSON.stringify(sampleSnapshot), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      )
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it("renders ErrorNotice instead of empty-schedule message when switching from an empty season to a failing season", async () => {
    const emptySnapshot = computePlayoffOdds({
      seasonId: "unsynced-season",
      seasonName: "Unsynced Season",
      seasonType: "fall",
      seasonStatus: "draft",
      configuredPlayoffTeams: 4,
      games: [],
      mode: "weighted",
      iterations: 1_000,
    })

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "Server error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      })
    )

    try {
      await act(async () => {
        root.render(<PlayoffOddsView season="unsynced-season" initialData={emptySnapshot} />)
      })
      expect(container.textContent).toContain("No regular-season schedule data available")

      // Switch to another season whose fetch fails
      await act(async () => {
        root.render(<PlayoffOddsView season="failing-season" />)
      })
      await act(async () => {
        await new Promise<void>((r) => { setTimeout(r, 20) })
      })

      const alert = container.querySelector('[role="alert"]')
      expect(alert).toBeTruthy()
      expect(container.textContent).not.toContain("No regular-season schedule data available")
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it("does not show previous populated season metadata bar when switching to a failing season", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "Season unavailable" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      })
    )

    try {
      await act(async () => {
        root.render(<PlayoffOddsView season="bash-2026-2027" initialData={sampleSnapshot} />)
      })
      expect(container.textContent).toContain("BASH 2026-2027")

      // Switch to a different season whose fetch fails
      await act(async () => {
        root.render(<PlayoffOddsView season="broken-season-2099" />)
      })
      await vi.waitFor(() => {
        expect(container.querySelector('[role="alert"]')).toBeTruthy()
      })
      expect(container.textContent).not.toContain("BASH 2026-2027")
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it("does not show previous season metadata bar when switching from past season (50/50) to failing default Current Season (weighted)", async () => {
    const past5050Snapshot = computePlayoffOdds({
      seasonId: "2024-2025",
      seasonName: "Fall 2024-25",
      seasonType: "fall",
      seasonStatus: "completed",
      configuredPlayoffTeams: 2,
      games: sampleSimGames.map((g) => ({ ...g, status: "final", awayScore: 3, homeScore: 2 })),
      mode: "50_50",
      iterations: 1_000,
    })

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "Current season unavailable" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      })
    )

    try {
      await act(async () => {
        root.render(
          <PlayoffOddsView
            season="2024-2025"
            initialMode="50_50"
            initialData={past5050Snapshot}
          />
        )
      })
      expect(container.textContent).toContain("Fall 2024-25")

      // Switch to default Current Season (season=undefined) in weighted mode while fetch fails
      await act(async () => {
        root.render(<PlayoffOddsView season={undefined} initialMode="weighted" />)
      })
      await vi.waitFor(() => {
        expect(container.querySelector('[role="alert"]')).toBeTruthy()
      })
      expect(container.textContent).not.toContain("Fall 2024-25")
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it("switches BigGamesSection into Team Rooting View (re-sorts by team swing, collapses rows, updates badge, and shows tooltip)", async () => {
    const mkCell = (playoffPct: number, playoffDelta: number): BigGameOutcomeCell => ({
      playoffPct,
      playoffDelta,
      avgSeed: 2.5,
      seedDelta: 0,
      lowSample: false,
    })

    const mkOutcomes = (vals: [number, number, number, number], cur: number) => ({
      away_reg: mkCell(vals[0], Number((vals[0] - cur).toFixed(1))),
      away_ot: mkCell(vals[1], Number((vals[1] - cur).toFixed(1))),
      home_ot: mkCell(vals[2], Number((vals[2] - cur).toFixed(1))),
      home_reg: mkCell(vals[3], Number((vals[3] - cur).toFixed(1))),
    })

    const watchGame: BigGameImpact = {
      gameId: "g-watch",
      date: "2026-11-14",
      time: "9:00am",
      location: "The Lick",
      isNextMatchday: true,
      awaySlug: "seals",
      awayName: "Seals",
      homeSlug: "loons",
      homeName: "Loons",
      awayWinProb: 45,
      homeWinProb: 55,
      totalPlayoffSwing: 40.6,
      totalSeedSwing: 1.2,
      outcomeSampleCounts: { away_reg: 3000, away_ot: 1500, home_ot: 1500, home_reg: 4000 },
      affectedTeams: [
        {
          slug: "seals",
          name: "Seals",
          isParticipant: true,
          currentPlayoffPct: 13.2,
          currentAvgSeed: 5.5,
          playoffSwing: 20.0,
          seedSwing: 0.5,
          bestOutcome: "away_reg",
          outcomes: mkOutcomes([25.2, 16.0, 10.0, 5.2], 13.2),
        },
        {
          slug: "loons",
          name: "Loons",
          isParticipant: true,
          currentPlayoffPct: 42.6,
          currentAvgSeed: 4.5,
          playoffSwing: 19.5,
          seedSwing: 0.5,
          bestOutcome: "home_reg",
          outcomes: mkOutcomes([32.1, 38.0, 46.1, 51.6], 42.6),
        },
        {
          slug: "landsharks",
          name: "Landsharks",
          isParticipant: false,
          currentPlayoffPct: 93.2,
          currentAvgSeed: 2.8,
          playoffSwing: 1.1,
          seedSwing: 0.12,
          bestOutcome: "away_reg",
          outcomes: mkOutcomes([93.7, 93.5, 93.5, 92.6], 93.2),
        },
      ],
    }

    const ownGame: BigGameImpact = {
      gameId: "g-own",
      date: "2026-11-14",
      time: "1:00pm",
      location: "The Lick",
      isNextMatchday: true,
      awaySlug: "loons",
      awayName: "Loons",
      homeSlug: "landsharks",
      homeName: "Landsharks",
      awayWinProb: 40,
      homeWinProb: 60,
      totalPlayoffSwing: 25.0,
      totalSeedSwing: 0.9,
      outcomeSampleCounts: { away_reg: 2800, away_ot: 1200, home_ot: 1500, home_reg: 4500 },
      affectedTeams: [
        {
          slug: "loons",
          name: "Loons",
          isParticipant: true,
          currentPlayoffPct: 42.6,
          currentAvgSeed: 4.5,
          playoffSwing: 16.2,
          seedSwing: 0.4,
          bestOutcome: "away_reg",
          outcomes: mkOutcomes([52.4, 47.0, 40.6, 36.2], 42.6),
        },
        {
          slug: "landsharks",
          name: "Landsharks",
          isParticipant: true,
          currentPlayoffPct: 93.2,
          currentAvgSeed: 2.8,
          playoffSwing: 8.8,
          seedSwing: 0.35,
          bestOutcome: "home_reg",
          outcomes: mkOutcomes([88.2, 90.4, 94.8, 97.0], 93.2),
        },
      ],
    }

    const rootingSnapshot: PlayoffOddsSnapshot = {
      ...sampleSnapshot,
      nextMatchdayDate: "2026-11-14",
      teams: [
        ...sampleSnapshot.teams.slice(0, 2),
        { ...sampleSnapshot.teams[0], slug: "landsharks", name: "Landsharks" },
      ],
      bigGames: [
        watchGame,
        ownGame,
        { ...ownGame, gameId: "g-later", date: "2026-11-21", isNextMatchday: false, totalPlayoffSwing: 99 },
      ],
    }

    await act(async () => {
      root.render(
        <BigGamesSection
          snapshot={rootingSnapshot}
          lockedOutcomes={{}}
          onToggleOutcome={() => {}}
          onClearLocked={() => {}}
          allUpcomingGames={[]}
        />
      )
    })

    // Only this week's matchday is shown — no "Next 2 matchdays" toggle or in-section team dropdown
    expect(container.querySelector('button[data-scope="two_weeks"]')).toBeNull()
    expect(container.querySelector("#big-games-team-filter")).toBeNull()
    expect(container.querySelector('a[href="/game/g-later"]')).toBeNull()

    // In "All teams" mode: subtitle explains playoff picture impact, and g-watch (40.6pp) comes before g-own (25.0pp)
    expect(container.textContent).toContain("Ranked by largest playoff picture impact.")
    let cards = Array.from(container.querySelectorAll("article"))
    expect(cards).toHaveLength(2)
    // Matchup team names link directly to the game page without date/time/Matchup clutter
    const matchupLink = cards[0].querySelector('a[href="/game/g-watch"]')
    expect(matchupLink?.textContent).toContain("Seals")
    expect(matchupLink?.textContent).toContain("Loons")
    expect(cards[0].textContent).not.toContain("Matchup")
    expect(cards[0].textContent).not.toContain("9:00am")
    expect(cards[0].textContent).toContain("League Playoff impact: 40.6pp")
    // Watching team (Landsharks) is collapsed by default behind "Impact to other teams (1)" zippy
    expect(cards[0].querySelectorAll("tbody th")).toHaveLength(2)
    const impactToggle = Array.from(cards[0].querySelectorAll("tbody button")).find((b) =>
      b.textContent?.includes("Impact to other teams (1)")
    ) as HTMLButtonElement
    expect(impactToggle).toBeTruthy()
    expect(impactToggle.getAttribute("aria-expanded")).toBe("false")
    expect(cards[1].textContent).toContain("League Playoff impact: 25.0pp")
    expect(cards[1].querySelectorAll("tbody th")).toHaveLength(2)
    expect(cards[1].textContent).not.toContain("Impact to other teams")

    // Clicking "Impact to other teams (1)" expands the watching team row, and clicking again collapses it
    await act(async () => {
      impactToggle.click()
    })
    expect(impactToggle.getAttribute("aria-expanded")).toBe("true")
    expect(cards[0].querySelectorAll("tbody th")).toHaveLength(3)
    expect(cards[0].querySelectorAll("tbody th")[2]?.textContent).toContain("Landsharks")
    expect(cards[0].querySelectorAll("tbody th")[2]?.textContent).toContain("Watching")
    await act(async () => {
      impactToggle.click()
    })
    expect(impactToggle.getAttribute("aria-expanded")).toBe("false")
    expect(cards[0].querySelectorAll("tbody th")).toHaveLength(2)

    // Focusing the League Playoff impact badge opens the "League-wide probability swing" tooltip
    const originalResizeObserverForBadge = globalThis.ResizeObserver
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    try {
      const impactBadge = Array.from(cards[0].querySelectorAll("button")).find((el) =>
        el.textContent?.includes("League Playoff impact: 40.6pp")
      ) as HTMLElement
      expect(impactBadge).toBeTruthy()
      await act(async () => {
        impactBadge.focus()
      })
      const impactTooltip = Array.from(document.body.querySelectorAll('[role="tooltip"]')).find((el) =>
        el.textContent?.includes("League-wide probability swing")
      )
      expect(impactTooltip).toBeTruthy()
      expect(impactTooltip?.textContent).toContain("exceed 100pp")
      await act(async () => {
        impactBadge.blur()
      })
    } finally {
      globalThis.ResizeObserver = originalResizeObserverForBadge
    }

    // Team view (Landsharks picked in the top Teams filter) -> Team Rooting View
    await act(async () => {
      root.render(
        <BigGamesSection
          snapshot={rootingSnapshot}
          lockedOutcomes={{}}
          onToggleOutcome={() => {}}
          onClearLocked={() => {}}
          allUpcomingGames={[]}
          lockedTeamSlug="landsharks"
        />
      )
    })

    expect(container.textContent).toContain(
      "Ranked by playoff swing for Landsharks — includes their own games and scoreboard-watching matchups that move their odds."
    )

    cards = Array.from(container.querySelectorAll("article"))
    expect(cards).toHaveLength(2)

    // Re-sorted: Landsharks' own game (8.8%) jumps to #1 ahead of scoreboard-watching game (1.1%)
    expect(cards[0].textContent).toContain("8.8% swing for Landsharks")
    expect(cards[0].querySelectorAll("tbody tr")).toHaveLength(1)
    expect(cards[0].querySelector("tbody th")?.textContent).toContain("Landsharks")
    expect(cards[0].querySelector("tbody th")?.textContent).not.toContain("Watching")

    expect(cards[1].textContent).toContain("1.1% swing for Landsharks")
    expect(cards[1].querySelectorAll("tbody tr")).toHaveLength(1)
    expect(cards[1].querySelector("tbody th")?.textContent).toContain("Landsharks")
    expect(cards[1].querySelector("tbody th")?.textContent).toContain("Watching")
    expect(cards[1].textContent).not.toContain("Impact to other teams")

    // Focusing the "Current" header opens its explainer tooltip
    const originalResizeObserver = globalThis.ResizeObserver
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    try {
      // Focusing the "Current" column header opens its baseline explainer tooltip
      const currentTrigger = Array.from(cards[0].querySelectorAll("thead th span")).find(
        (el) => el.textContent === "Current"
      ) as HTMLElement
      expect(currentTrigger).toBeTruthy()
      await act(async () => {
        currentTrigger.focus()
      })
      const currentTooltip = Array.from(document.body.querySelectorAll('[role="tooltip"]')).find((el) =>
        el.textContent?.includes("current chance to make the playoffs before this game is played")
      )
      expect(currentTooltip).toBeTruthy()
      await act(async () => {
        currentTrigger.blur()
      })
    } finally {
      globalThis.ResizeObserver = originalResizeObserver
    }

    // Back to "All teams" restores participant rows + collapsed zippy
    await act(async () => {
      root.render(
        <BigGamesSection
          snapshot={rootingSnapshot}
          lockedOutcomes={{}}
          onToggleOutcome={() => {}}
          onClearLocked={() => {}}
          allUpcomingGames={[]}
        />
      )
    })
    cards = Array.from(container.querySelectorAll("article"))
    expect(cards[0].textContent).toContain("League Playoff impact: 40.6pp")
    expect(cards[0].querySelectorAll("tbody th")).toHaveLength(2)
    expect(cards[0].textContent).toContain("Impact to other teams (1)")

    // Seed-focus fallback (Summer allTeamsQualify) renders "League seed impact: X.XX"
    const seedOnlySnapshot: PlayoffOddsSnapshot = {
      ...rootingSnapshot,
      format: { ...rootingSnapshot.format, allTeamsQualify: true },
    }
    await act(async () => {
      root.render(
        <BigGamesSection
          snapshot={seedOnlySnapshot}
          lockedOutcomes={{}}
          onToggleOutcome={() => {}}
          onClearLocked={() => {}}
          allUpcomingGames={[]}
        />
      )
    })
    expect(container.textContent).toContain("Ranked by largest seeding impact.")
    expect(container.textContent).toContain("League seed impact: 1.20")
  })

  it("displays rounded seed percentages in the matrix and honest 1-decimal probability with MC margin on hover/focus", async () => {
    // Unique season id avoids reusing SWR cache entries populated by earlier tests
    const customSnapshot: PlayoffOddsSnapshot = {
      ...sampleSnapshot,
      seasonId: "seed-tooltip-season",
      teams: sampleSnapshot.teams.map((t, idx) =>
        idx === 0
          ? { ...t, seedPcts: [55.791, 24.104, 15.605, 4.5] }
          : t
      ),
    }

    const originalResizeObserver = globalThis.ResizeObserver
    globalThis.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }

    try {
      await act(async () => {
        root.render(<PlayoffOddsView season="seed-tooltip-season" initialData={customSnapshot} />)
      })

      // First team's Seed 1 cell displays rounded "56"
      const seedCell = Array.from(container.querySelectorAll("tbody tr:first-child td")).find(
        (td) => td.textContent === "56"
      ) as HTMLElement
      expect(seedCell).toBeTruthy()

      // Hovering (pointerMove) opens tooltip with honest 1-decimal precision ("55.8%") and ± MC margin
      await act(async () => {
        seedCell.dispatchEvent(new MouseEvent("pointermove", { bubbles: true }))
        await new Promise<void>((r) => { setTimeout(r, 150) })
      })
      const tooltip = Array.from(document.body.querySelectorAll('[role="tooltip"]')).find((el) =>
        el.textContent?.includes("55.8%")
      )
      expect(tooltip).toBeTruthy()
      expect(tooltip?.textContent).toContain("±")
      expect(tooltip?.textContent).toContain("Seed #1")
    } finally {
      globalThis.ResizeObserver = originalResizeObserver
    }
  })

  it("renders completed seasons as historical replays with charts and final table while hiding Big Games and Team What-If", async () => {
    const completedSnapshot: PlayoffOddsSnapshot = {
      ...sampleSnapshot,
      seasonId: "2019-2020",
      seasonName: "Fall 2019-2020",
      seasonStatus: "completed",
      endedEarly: true,
      gamesRemaining: 0,
      bigGames: [],
      teams: sampleSnapshot.teams.map((t) => ({
        ...t,
        gamesRemaining: 0,
        nextGame: null,
        whatIfRows: [],
      })),
    }

    await act(async () => {
      root.render(<PlayoffOddsView season="2019-2020" initialData={completedSnapshot} />)
    })

    // Archival indicator + truncated-season note visible
    expect(container.textContent).toContain("Fall 2019-2020 playoff odds")
    expect(container.textContent).toContain("Final regular season")
    expect(container.textContent).toContain("Season ended early.")

    // League charts and final odds table stay visible
    expect(container.textContent).toContain("Chance will make playoffs")
    expect(container.textContent).toContain("Chance to make playoffs")

    // Big Games section is hidden in All Teams view (no empty-state card)
    expect(container.textContent).not.toContain("This week's games")
    expect(container.textContent).not.toContain("Regular season complete — no remaining games")

    // Switch to Team View for Seals
    const teamsGroup = container.querySelector('[role="group"][aria-label="Teams"]') as HTMLElement
    const sealsBtn = Array.from(teamsGroup.querySelectorAll("button")).find(
      (b) => b.textContent === "Seals"
    ) as HTMLButtonElement
    await act(async () => {
      sealsBtn.click()
    })

    // Team View scorecards & trajectory chart render, while What-If finish & Big Games stay hidden
    expect(container.textContent).toContain("Season trajectory")
    expect(container.textContent).not.toContain("Finish scenarios")
    expect(container.textContent).not.toContain("This week's games")
  })

  it("renders Att and Full Str columns in PlayoffOddsTable with null-safe formatting and weighted-mode scoping", async () => {
    const attGames: PlayoffSimGame[] = sampleSimGames.map((g) => {
      if (g.id === "g1") return { ...g, awayAttendance: 8, homeAttendance: 13 }
      if (g.id === "g2") return { ...g, awayAttendance: 11, homeAttendance: 11 }
      // g3, g4 intentionally lack attendance; seals played g1 (13) and g3 (null), kings played g1 (8) and g4 (null),
      // while teams without any boxscores in another scenario show "—"
      return g
    })
    const attSnapshot = computePlayoffOdds({
      seasonId: "att-table-test",
      seasonName: "Attendance Table Test",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games: attGames,
      mode: "weighted",
      iterations: 2_000,
    })

    // Force one team (yetis) to have null avgAttendance and kings to have exact 8.3 / .542 / +0.042 for deterministic display assertions
    const customSnapshot: PlayoffOddsSnapshot = {
      ...attSnapshot,
      teams: attSnapshot.teams.map((t) => {
        if (t.slug === "kings") {
          return {
            ...t,
            avgAttendance: 8.3,
            attendanceTier: "low",
            strength: 0.5,
            fullStrength: 0.542,
            attendanceDelta: 0.042,
          }
        }
        if (t.slug === "yetis") {
          return {
            ...t,
            avgAttendance: null,
            attendanceTier: null,
            fullStrength: t.strength,
            attendanceDelta: 0,
          }
        }
        return t
      }),
    }

    await act(async () => {
      root.render(
        <PlayoffOddsTable
          snapshot={customSnapshot}
          selectedTeamSlug={null}
          onSelectTeam={() => {}}
        />
      )
    })

    // Switch mobile column tab to "Record & strength"
    const detailsTab = Array.from(container.querySelectorAll('[role="tab"]')).find((b) =>
      b.textContent?.includes("Record & strength")
    ) as HTMLButtonElement
    expect(detailsTab).toBeTruthy()
    await act(async () => {
      detailsTab.click()
    })

    expect(container.textContent).toContain("Att")
    expect(container.textContent).toContain("Full Str")
    expect(container.textContent).toContain("8.3")
    expect(container.textContent).not.toContain("Low")
    expect(container.textContent).not.toContain("High")
    expect(container.textContent).toContain(".542")
    expect(container.textContent).not.toContain("+0.042")
    expect(container.textContent).toContain("—")

    const fullStrTooltipCells = Array.from(container.querySelectorAll("td, th")).filter((el) =>
      el.getAttribute("title")?.includes("Full Str: Attendance adjusted strength. Projected Str assumes even attendance.")
    )
    expect(fullStrTooltipCells.length).toBeGreaterThan(0)
    expect(
      fullStrTooltipCells.some((el) => el.getAttribute("title")?.includes("Delta vs. Str"))
    ).toBe(false)

    // Sorting Att places null ("—") last in both descending and ascending order
    const attSortBtn = Array.from(container.querySelectorAll("thead button")).find((b) =>
      b.textContent?.trim() === "Att"
    ) as HTMLButtonElement
    expect(attSortBtn).toBeTruthy()
    await act(async () => {
      attSortBtn.click()
    })
    let rowNames = Array.from(container.querySelectorAll("tbody tr th button")).map((b) => b.textContent)
    expect(rowNames[rowNames.length - 1]).toBe("Yetis")
    await act(async () => {
      attSortBtn.click()
    })
    rowNames = Array.from(container.querySelectorAll("tbody tr th button")).map((b) => b.textContent)
    expect(rowNames[rowNames.length - 1]).toBe("Yetis")

    // Non-weighted mode (50_50) scopes Full Str out (renders "—" instead of projected Full Str)
    await act(async () => {
      root.render(
        <PlayoffOddsTable
          snapshot={{ ...customSnapshot, mode: "50_50" }}
          selectedTeamSlug={null}
          onSelectTeam={() => {}}
        />
      )
    })
    expect(container.textContent).not.toContain(".542")
  })

  it("renders PlayoffOddsMethodology with 4 simulation modes and defers detailed attendance/Bayesian sections to the full methodology page", async () => {
    await act(async () => {
      root.render(<PlayoffOddsMethodology snapshot={sampleSnapshot} />)
    })

    expect(container.textContent).toContain("BASH Weighted (Default):")
    expect(container.textContent).toContain("BASH Full-Strength Adj:")
    expect(container.textContent).toContain("50/50:")
    expect(container.textContent).toContain("SCS Classic:")
    expect(container.textContent).toContain("See our full methodology here")
    expect(container.textContent).toContain("Postseason Bracket & Cup Odds:")
    expect(container.textContent).toContain("285")
    expect(container.textContent).toContain("MoneyPuck")
    expect(container.textContent).not.toContain("Attendance impact & full-strength rating")
    expect(container.textContent).not.toContain("Bayesian strength uncertainty:")

    // Full methodology guide includes postseason bracket equations and 285-game empirical BASH playoff evaluation
    await act(async () => {
      root.render(<PlayoffOddCalculationsPage />)
    })
    expect(container.textContent).toContain("Postseason bracket simulation & Championship Wheel")
    expect(container.textContent).toContain("285")
    expect(container.textContent).toContain("62.2%")
    expect(container.textContent).toContain("61.9%")
    expect(container.textContent).toContain("13.41")
    expect(container.textContent).toContain("52.0%")
    expect(container.textContent).toContain("42.3%")
    expect(container.textContent).toContain("MoneyPuck")
  })

  it("switches to BASH Full-Strength Adj mode, preserves Observed Str, applies What-If Attendance overrides, and ignores net-neutral overrides", async () => {
    const attGames: PlayoffSimGame[] = sampleSimGames.map((g) => {
      if (g.status !== "final") return g
      // Kings consistently short-benched (7 vs 14) so Full-Strength Adj shifts odds upward
      if (g.awaySlug === "kings") return { ...g, awayAttendance: 7, homeAttendance: 14 }
      if (g.homeSlug === "kings") return { ...g, awayAttendance: 14, homeAttendance: 7 }
      return { ...g, awayAttendance: 11, homeAttendance: 11 }
    })
    const attSnapshot = computePlayoffOdds({
      seasonId: "bash-2026-2027",
      seasonName: "BASH 2026-2027",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games: attGames,
      mode: "weighted",
      iterations: 2_000,
    })

    const fullStrSnapshot = computePlayoffOdds({
      seasonId: "bash-2026-2027",
      seasonName: "BASH 2026-2027",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games: attGames,
      mode: "full_strength",
      iterations: 2_000,
    })

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input)
      const snap = url.includes("mode=full_strength") ? fullStrSnapshot : attSnapshot
      return new Response(JSON.stringify(snap), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    })

    try {
      await act(async () => {
        root.render(<PlayoffOddsView season="bash-2026-2027" initialData={attSnapshot} />)
      })

      const modelSelect = container.querySelector("#playoff-odds-stats-model") as HTMLSelectElement
      const optionValues = Array.from(modelSelect.options).map((o) => o.value)
      const optionLabels = Array.from(modelSelect.options).map((o) => o.textContent)
      expect(optionValues).toEqual(["weighted", "full_strength", "50_50", "classic"])
      expect(optionLabels).toEqual([
        "BASH Weighted",
        "BASH Full-Strength Adj",
        "50/50",
        "SCS Classic",
      ])
      // Filter bar no longer renders a separate Full-Strength What-If toggle
      expect(container.textContent).not.toContain("Full-Strength What-If")

      const kingsBaselineStr = attSnapshot.teams.find((t) => t.slug === "kings")!.strength
      const kingsBaselineStrLabel = `.${Math.round(kingsBaselineStr * 1000).toString().padStart(3, "0")}`
      expect(container.textContent).toContain(kingsBaselineStrLabel)

      await act(async () => {
        modelSelect.value = "full_strength"
        modelSelect.dispatchEvent(new Event("change", { bubbles: true }))
      })
      await act(async () => {
        await new Promise<void>((r) => { setTimeout(r, 20) })
      })

      // Observed Str stays rendered on the table row in BASH Full-Strength Adj mode, and What-If Attendance stays available
      expect(container.textContent).toContain(kingsBaselineStrLabel)
      expect(container.textContent).toContain("BASH Full-Strength Adj")
      expect(container.textContent).toContain("What-If Attendance")

      // Net-neutral attendance selections (Avg alone, or equal Low/Low) must NOT activate What-If mode
      const benchToggle = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("What-If Attendance")
      ) as HTMLButtonElement
      await act(async () => {
        benchToggle.click()
      })
      const firstCard = benchToggle.closest("article") as HTMLElement
      const avgButtons = Array.from(firstCard.querySelectorAll("button")).filter(
        (b) => b.textContent?.trim() === "Avg"
      )
      const lowButtons = Array.from(firstCard.querySelectorAll("button")).filter(
        (b) => b.textContent?.trim() === "Low"
      )
      const highButtons = Array.from(firstCard.querySelectorAll("button")).filter(
        (b) => b.textContent?.trim() === "High"
      )

      await act(async () => {
        avgButtons[0].click()
      })
      expect(container.textContent).not.toContain("What-If scenario active")

      await act(async () => {
        lowButtons[0].click()
        lowButtons[1].click()
      })
      expect(container.textContent).not.toContain("What-If scenario active")

      // Asymmetric Low vs High DOES activate What-If in full_strength mode and resets via Reset What-If
      await act(async () => {
        highButtons[1].click()
      })
      expect(container.textContent).toContain("What-If scenario active")
      expect(container.textContent).toContain("1 bench")

      const resetBtn = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("Reset What-If")
      ) as HTMLButtonElement
      expect(resetBtn).toBeTruthy()
      await act(async () => {
        resetBtn.click()
      })
      expect(container.textContent).not.toContain("What-If scenario active")
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it("expands What-If Attendance on Big Game cards, shifts odds, clears on re-click or outcome lock, and disables locked cards", async () => {
    await act(async () => {
      root.render(<PlayoffOddsView season="bash-2026-2027" initialData={sampleSnapshot} />)
    })

    const benchToggle = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("What-If Attendance")
    ) as HTMLButtonElement
    expect(benchToggle).toBeTruthy()
    expect(benchToggle.getAttribute("aria-expanded")).toBe("false")

    await act(async () => {
      benchToggle.click()
    })
    expect(benchToggle.getAttribute("aria-expanded")).toBe("true")

    const firstCard = benchToggle.closest("article") as HTMLElement
    const lowButtons = Array.from(firstCard.querySelectorAll("button")).filter(
      (b) => b.textContent?.trim() === "Low"
    )
    const highButtons = Array.from(firstCard.querySelectorAll("button")).filter(
      (b) => b.textContent?.trim() === "High"
    )
    expect(lowButtons.length).toBeGreaterThanOrEqual(2)
    expect(highButtons.length).toBeGreaterThanOrEqual(2)

    await act(async () => {
      lowButtons[0].click()
      highButtons[1].click()
    })
    expect(container.textContent).toContain("What-If scenario active")
    expect(container.textContent).toContain("1 bench")
    expect(lowButtons[0].getAttribute("aria-pressed")).toBe("true")
    expect(highButtons[1].getAttribute("aria-pressed")).toBe("true")

    // Re-clicking active tier clears that side back to default
    await act(async () => {
      lowButtons[0].click()
    })
    expect(lowButtons[0].getAttribute("aria-pressed")).toBe("false")
    expect(highButtons[1].getAttribute("aria-pressed")).toBe("true")

    // Locking an outcome on that card clears its attendance override
    const lockBtn = firstCard.querySelector('button[title*="in What-If mode"]') as HTMLButtonElement
    expect(lockBtn).toBeTruthy()
    await act(async () => {
      lockBtn.click()
    })
    expect(container.textContent).toContain("1 game locked")
    expect(container.textContent).not.toContain("1 bench")

    // Standalone BigGamesSection disables What-If Attendance on a card whose gameId is locked
    const targetBigGame =
      sampleSnapshot.bigGames.find((g) => g.isNextMatchday) ?? sampleSnapshot.bigGames[0]
    await act(async () => {
      root.render(
        <BigGamesSection
          snapshot={sampleSnapshot}
          lockedOutcomes={{ [targetBigGame.gameId]: "away_reg" }}
          onToggleOutcome={() => {}}
          onClearLocked={() => {}}
          allUpcomingGames={sampleSnapshot.regularGames.filter((g) => g.status !== "final")}
          showAttendanceWhatIf
          attendanceOverrides={{}}
          onChangeAttendanceOverride={() => {}}
        />
      )
    })
    const lockedCard = container
      .querySelector(`a[href="/game/${targetBigGame.gameId}"]`)
      ?.closest("article") as HTMLElement
    expect(lockedCard).toBeTruthy()
    const disabledBenchBtn = Array.from(lockedCard.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("What-If Attendance")
    ) as HTMLButtonElement
    expect(disabledBenchBtn).toBeTruthy()
    expect(disabledBenchBtn.disabled).toBe(true)
  })

  it("hides and clears attendance What-If overrides when switching to 50_50 or classic so they do not resurrect on return", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input)
      const nextMode = url.includes("mode=classic")
        ? "classic"
        : url.includes("mode=50_50")
          ? "50_50"
          : url.includes("mode=full_strength")
            ? "full_strength"
            : "weighted"
      const nextSnap = computePlayoffOdds({
        seasonId: "bash-2026-2027",
        seasonName: "BASH 2026-2027",
        seasonType: "fall",
        seasonStatus: "active",
        configuredPlayoffTeams: 2,
        games: sampleSimGames,
        mode: nextMode,
        iterations: 1_000,
      })
      return new Response(JSON.stringify(nextSnap), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    })

    try {
      await act(async () => {
        root.render(<PlayoffOddsView season="bash-2026-2027" initialData={sampleSnapshot} />)
      })

      const benchToggle = Array.from(container.querySelectorAll("button")).find((b) =>
        b.textContent?.includes("What-If Attendance")
      ) as HTMLButtonElement
      await act(async () => {
        benchToggle.click()
      })
      const firstCard = benchToggle.closest("article") as HTMLElement
      const lowBtn = Array.from(firstCard.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === "Low"
      ) as HTMLButtonElement
      await act(async () => {
        lowBtn.click()
      })
      expect(container.textContent).toContain("What-If scenario active")

      const modelSelect = container.querySelector("#playoff-odds-stats-model") as HTMLSelectElement
      await act(async () => {
        modelSelect.value = "50_50"
        modelSelect.dispatchEvent(new Event("change", { bubbles: true }))
      })
      await act(async () => {
        await new Promise<void>((r) => { setTimeout(r, 20) })
      })

      expect(
        Array.from(container.querySelectorAll("button")).some((b) =>
          b.textContent?.includes("What-If Attendance")
        )
      ).toBe(false)
      expect(container.textContent).not.toContain("What-If scenario active")

      await act(async () => {
        modelSelect.value = "classic"
        modelSelect.dispatchEvent(new Event("change", { bubbles: true }))
      })
      await act(async () => {
        await new Promise<void>((r) => { setTimeout(r, 20) })
      })

      expect(
        Array.from(container.querySelectorAll("button")).some((b) =>
          b.textContent?.includes("What-If Attendance")
        )
      ).toBe(false)
      expect(container.textContent).not.toContain("What-If scenario active")

      // Switching back to full_strength must NOT resurrect the cleared weighted attendance override
      await act(async () => {
        modelSelect.value = "full_strength"
        modelSelect.dispatchEvent(new Event("change", { bubbles: true }))
      })
      await act(async () => {
        await new Promise<void>((r) => { setTimeout(r, 20) })
      })

      expect(
        Array.from(container.querySelectorAll("button")).some((b) =>
          b.textContent?.includes("What-If Attendance")
        )
      ).toBe(true)
      expect(container.textContent).not.toContain("What-If scenario active")
      expect(container.textContent).not.toContain("1 bench")
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it("renders TeamOddsPanel Attendance scorecard with Low/High-only badges, win/loss splits, and mode-aware Full Str", async () => {
    const panelGames: PlayoffSimGame[] = [
      // Kings win (att 9) vs Seals loss (att 11)
      { id: "g1", date: "2026-10-10", time: "9:00am", location: "The Lick", awaySlug: "kings", awayName: "Kings", homeSlug: "seals", homeName: "Seals", awayScore: 5, homeScore: 2, awayAttendance: 9, homeAttendance: 11, status: "final", isOvertime: false, hasShootout: false, isForfeit: false },
      // Kings loss (att 7) vs Loons win (att 14)
      { id: "g2", date: "2026-10-10", time: "11:00am", location: "The Lick", awaySlug: "loons", awayName: "Loons", homeSlug: "kings", homeName: "Kings", awayScore: 4, homeScore: 2, awayAttendance: 14, homeAttendance: 7, status: "final", isOvertime: false, hasShootout: false, isForfeit: false },
      // Forfeit win for Kings (att 15) — must be excluded from win/loss attendance splits
      { id: "g3", date: "2026-10-17", time: "9:00am", location: "The Lick", awaySlug: "kings", awayName: "Kings", homeSlug: "yetis", homeName: "Yetis", awayScore: 5, homeScore: 0, awayAttendance: 15, homeAttendance: null, status: "final", isOvertime: false, hasShootout: false, isForfeit: true },
      // Tie between Seals (att 11) and Loons (att 13) — must be excluded from win/loss splits
      { id: "g4", date: "2026-10-17", time: "11:00am", location: "The Lick", awaySlug: "seals", awayName: "Seals", homeSlug: "loons", homeName: "Loons", awayScore: 3, homeScore: 3, awayAttendance: 11, homeAttendance: 13, status: "final", isOvertime: false, hasShootout: false, isForfeit: false },
      // Upcoming
      { id: "g5", date: "2026-10-24", time: "9:00am", location: "The Lick", awaySlug: "kings", awayName: "Kings", homeSlug: "seals", homeName: "Seals", awayScore: null, homeScore: null, status: "upcoming", isOvertime: false, hasShootout: false, isForfeit: false },
      { id: "g6", date: "2026-10-24", time: "11:00am", location: "The Lick", awaySlug: "yetis", awayName: "Yetis", homeSlug: "loons", homeName: "Loons", awayScore: null, homeScore: null, status: "upcoming", isOvertime: false, hasShootout: false, isForfeit: false },
    ]
    const panelSnapshot = computePlayoffOdds({
      seasonId: "bash-2026-2027",
      seasonName: "BASH 2026-2027",
      seasonType: "fall",
      seasonStatus: "active",
      configuredPlayoffTeams: 2,
      games: panelGames,
      mode: "weighted",
      iterations: 1_000,
    })

    const kings = panelSnapshot.teams.find((t) => t.slug === "kings")!
    const seals = panelSnapshot.teams.find((t) => t.slug === "seals")!
    const loons = panelSnapshot.teams.find((t) => t.slug === "loons")!
    const yetis = panelSnapshot.teams.find((t) => t.slug === "yetis")!

    // Low-tier team (Kings: avg 8.0, Wins 9.0, Losses 7.0, forfeit excluded) + Full Str visible in weighted mode
    await act(async () => {
      root.render(<TeamOddsPanel team={kings} snapshot={panelSnapshot} isWhatIfActive={false} />)
    })
    expect(container.textContent).toContain("Attendance")
    expect(container.textContent).toContain("8.0 avg")
    expect(container.textContent).toContain("Low")
    expect(container.textContent).toContain("Wins: 9.0 · Losses: 7.0")
    expect(container.textContent).toContain("· Full .")

    // Full Str also renders in full_strength mode
    await act(async () => {
      root.render(
        <TeamOddsPanel
          team={kings}
          snapshot={{ ...panelSnapshot, mode: "full_strength" }}
          isWhatIfActive={false}
        />
      )
    })
    expect(container.textContent).toContain("· Full .")

    // Full Str hides in 50_50 and classic modes
    for (const nonWeightedMode of ["50_50", "classic"] as const) {
      await act(async () => {
        root.render(
          <TeamOddsPanel
            team={kings}
            snapshot={{ ...panelSnapshot, mode: nonWeightedMode }}
            isWhatIfActive={false}
          />
        )
      })
      expect(container.textContent).not.toContain("· Full .")
    }

    // Avg-tier team (Seals: avg 11.0, 0 wins, 1 loss at 11.0, tie excluded) omits the redundant "Avg" badge
    await act(async () => {
      root.render(<TeamOddsPanel team={seals} snapshot={panelSnapshot} isWhatIfActive={false} />)
    })
    expect(container.textContent).toContain("11.0 avg")
    expect(container.textContent).toContain("Wins: — · Losses: 11.0")
    expect(
      Array.from(container.querySelectorAll("span")).some((s) => s.textContent?.trim() === "Avg")
    ).toBe(false)

    // High-tier team (Loons: avg 13.5, Wins 14.0, 0 losses, tie excluded) shows High badge
    await act(async () => {
      root.render(<TeamOddsPanel team={loons} snapshot={panelSnapshot} isWhatIfActive={false} />)
    })
    expect(container.textContent).toContain("13.5 avg")
    expect(container.textContent).toContain("High")
    expect(container.textContent).toContain("Wins: 14.0 · Losses: —")

    // Team with no boxscore data (Yetis) renders fallback copy
    await act(async () => {
      root.render(<TeamOddsPanel team={yetis} snapshot={panelSnapshot} isWhatIfActive={false} />)
    })
    expect(container.textContent).toContain("No boxscore data")
  })

  it("gracefully hydrates legacy pre-deploy v5 snapshots missing attendance fields without throwing or rendering NaN", async () => {
    const legacyCalibration = { ...sampleSnapshot.calibration } as Record<string, unknown>
    delete legacyCalibration.attendance
    const legacyTeams = sampleSnapshot.teams.map((t) => {
      const copy = { ...t } as Record<string, unknown>
      delete copy.avgAttendance
      delete copy.attendanceTier
      delete copy.fullStrength
      delete copy.attendanceDelta
      return copy
    })
    const legacySnapshot = {
      ...sampleSnapshot,
      calibration: legacyCalibration,
      teams: legacyTeams,
    } as unknown as PlayoffOddsSnapshot

    await act(async () => {
      root.render(
        <PlayoffOddsTable
          snapshot={legacySnapshot}
          selectedTeamSlug={null}
          onSelectTeam={() => {}}
        />
      )
    })

    // Switch mobile tab to Record & strength and exercise Att & Full Str sorting
    const detailsTab = Array.from(container.querySelectorAll('[role="tab"]')).find((b) =>
      b.textContent?.includes("Record & strength")
    ) as HTMLButtonElement
    await act(async () => {
      detailsTab.click()
    })
    const attSortBtn = Array.from(container.querySelectorAll("thead button")).find(
      (b) => b.textContent?.trim() === "Att"
    ) as HTMLButtonElement
    const fullStrSortBtn = Array.from(container.querySelectorAll("thead button")).find(
      (b) => b.textContent?.trim() === "Full Str"
    ) as HTMLButtonElement
    await act(async () => {
      attSortBtn.click()
      fullStrSortBtn.click()
    })
    expect(container.textContent).not.toContain("NaN")
    expect(
      Array.from(container.querySelectorAll("[title]")).some((el) =>
        el.getAttribute("title")?.includes("NaN")
      )
    ).toBe(false)

    // TeamOddsPanel & PlayoffOddsMethodology also render safely on v5 snapshots
    const legacyKings = legacySnapshot.teams[0]
    await act(async () => {
      root.render(
        <>
          <TeamOddsPanel team={legacyKings} snapshot={legacySnapshot} isWhatIfActive={false} />
          <PlayoffOddsMethodology snapshot={legacySnapshot} />
        </>
      )
    })
    expect(container.textContent).toContain("No boxscore data")
    expect(container.textContent).toContain("How playoff odds are calculated")
    expect(container.textContent).not.toContain("NaN")
  })

  it("immediately hides What-If Attendance while a switch from weighted to 50_50 is still in flight", async () => {
    let resolveDeferred: ((res: Response) => void) | null = null
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() => {
      return new Promise<Response>((resolve) => {
        resolveDeferred = resolve
      })
    })

    try {
      await act(async () => {
        root.render(<PlayoffOddsView season="bash-2026-2027" initialData={sampleSnapshot} />)
      })

      expect(
        Array.from(container.querySelectorAll("button")).some((b) =>
          b.textContent?.includes("What-If Attendance")
        )
      ).toBe(true)

      // Switch to 50_50 while the fetch stays unresolved (keepPreviousData still holds weighted snapshot)
      const modelSelect = container.querySelector("#playoff-odds-stats-model") as HTMLSelectElement
      await act(async () => {
        modelSelect.value = "50_50"
        modelSelect.dispatchEvent(new Event("change", { bubbles: true }))
      })

      expect(
        Array.from(container.querySelectorAll("button")).some((b) =>
          b.textContent?.includes("What-If Attendance")
        )
      ).toBe(false)

      // Resolve deferred response to clean up pending promise
      const fiftySnap = computePlayoffOdds({
        seasonId: "bash-2026-2027",
        seasonName: "BASH 2026-2027",
        seasonType: "fall",
        seasonStatus: "active",
        configuredPlayoffTeams: 2,
        games: sampleSimGames,
        mode: "50_50",
        iterations: 1_000,
      })
      await act(async () => {
        resolveDeferred?.(
          new Response(JSON.stringify(fiftySnap), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        )
        await new Promise<void>((r) => { setTimeout(r, 10) })
      })
    } finally {
      fetchSpy.mockRestore()
    }
  })

  it("defaults to Season Trends, switches to Championship Wheel with ?chart=wheel sync, preserves chart across team drill-down, and clicks slices into TeamOddsPanel", async () => {
    const urlCalls: Array<{ mode: string; team?: string; chart?: string }> = []
    await act(async () => {
      root.render(
        <PlayoffOddsView
          season="bash-2026-2027"
          initialData={sampleSnapshot}
          onUrlStateChange={(next) => urlCalls.push(next)}
        />
      )
    })

    const chartTablist = container.querySelector('[role="tablist"][aria-label="League visualization"]')
    expect(chartTablist).toBeTruthy()
    const tabs = Array.from(chartTablist!.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
    expect(tabs.map((t) => t.textContent?.trim())).toEqual(["Season Trends", "Championship Wheel"])
    expect(tabs[0].getAttribute("aria-selected")).toBe("true")
    expect(tabs[1].getAttribute("aria-selected")).toBe("false")
    expect(container.querySelector("svg[aria-label*='championship probability wheel']")).toBeNull()

    // Switch to Championship Wheel
    await act(async () => {
      tabs[1].click()
    })
    expect(tabs[1].getAttribute("aria-selected")).toBe("true")
    expect(urlCalls[urlCalls.length - 1]).toEqual({ mode: "weighted", team: undefined, chart: "wheel" })
    expect(container.querySelector("svg[aria-label*='championship probability wheel']")).toBeTruthy()
    expect(container.querySelector('[data-wheel-ring="makePlayoffs"]')).toBeTruthy()
    expect(container.querySelector('[data-wheel-ring="winCup"]')).toBeTruthy()

    // Clicking a wheel slice drills into TeamOddsPanel while preserving chart: "wheel"
    const kingsSlice = container.querySelector('[data-wheel-slice="winCup:kings"]') as SVGGElement
    expect(kingsSlice).toBeTruthy()
    await act(async () => {
      kingsSlice.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    })
    expect(urlCalls[urlCalls.length - 1]).toEqual({ mode: "weighted", team: "kings", chart: "wheel" })
    expect(container.textContent).toContain("Projected Seed")

    // Returning to All teams lands back on Championship Wheel
    const teamsGroup = container.querySelector('[role="group"][aria-label="Teams"]') as HTMLElement
    const allTeamsBtn = Array.from(teamsGroup.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "All teams"
    ) as HTMLButtonElement
    await act(async () => {
      allTeamsBtn.click()
    })
    expect(container.querySelector("svg[aria-label*='championship probability wheel']")).toBeTruthy()
  })

  it("renders the Make Playoffs 100% outer ring in Summer Championship Wheel", async () => {
    const summerTeams = ["a", "b", "c", "d", "e", "f"]
    const summerGames: PlayoffSimGame[] = []
    let gid = 1
    for (let i = 0; i < summerTeams.length; i++) {
      for (let j = i + 1; j < summerTeams.length; j++) {
        const final = gid <= 6
        summerGames.push({
          id: `sg${gid++}`,
          date: final ? "2026-07-04" : "2026-07-11",
          time: "10:00am",
          location: "The Lick",
          awaySlug: summerTeams[i],
          awayName: summerTeams[i].toUpperCase(),
          homeSlug: summerTeams[j],
          homeName: summerTeams[j].toUpperCase(),
          awayScore: final ? 6 : null,
          homeScore: final ? 4 : null,
          status: final ? "final" : "upcoming",
          isOvertime: false,
          hasShootout: false,
          isForfeit: false,
        })
      }
    }
    const summerSnap = computePlayoffOdds({
      seasonId: "2026-summer-wheel-test",
      seasonName: "2026 Summer",
      seasonType: "summer",
      seasonStatus: "active",
      configuredPlayoffTeams: 6,
      games: summerGames,
      mode: "weighted",
      iterations: 2_000,
    })

    await act(async () => {
      root.render(
        <PlayoffOddsView
          season="2026-summer-wheel-test"
          initialChart="wheel"
          initialData={summerSnap}
        />
      )
    })

    const outerRing = container.querySelector('[data-wheel-ring="makePlayoffs"]')
    expect(outerRing).toBeTruthy()
    expect(outerRing!.querySelectorAll('[data-wheel-slice^="makePlayoffs:"]').length).toBe(6)
    expect(container.querySelector('[data-wheel-ring="makeSemis"]')).toBeTruthy()
    expect(container.querySelector('[data-wheel-ring="makeFinals"]')).toBeTruthy()
    expect(container.querySelector('[data-wheel-ring="winCup"]')).toBeTruthy()
    expect(container.textContent).toContain("100%")
  })

  it("clears ?chart=wheel when leaving Playoff Odds tab in StandingsContent and preserves it on return", async () => {
    searchParamsState.view = "odds"
    searchParamsState.chart = "wheel"
    const replaceSpy = vi.spyOn(window.history, "replaceState")
    try {
      const dummyStanding: Standing = {
        slug: "kings",
        team: "Kings",
        gp: 2,
        w: 2,
        otw: 0,
        l: 0,
        otl: 0,
        gf: 10,
        ga: 5,
        gd: 5,
        pts: 6,
      }
      const dummyGames: BashGame[] = []
      await act(async () => {
        root.render(
          <StandingsContent
            initialData={{ standings: [dummyStanding], games: dummyGames, lastUpdated: new Date().toISOString() }}
            initialPlayoffOdds={sampleSnapshot}
          />
        )
      })

      expect(container.querySelector("svg[aria-label*='championship probability wheel']")).toBeTruthy()

      const standingsTab = container.querySelector("#standings-tab-standings") as HTMLButtonElement
      await act(async () => {
        standingsTab.click()
      })
      const lastStandingsUrl = String(replaceSpy.mock.calls[replaceSpy.mock.calls.length - 1]?.[2] ?? "")
      expect(lastStandingsUrl).not.toContain("chart=")

      const oddsTab = container.querySelector("#standings-tab-odds") as HTMLButtonElement
      await act(async () => {
        oddsTab.click()
      })
      const lastOddsUrl = String(replaceSpy.mock.calls[replaceSpy.mock.calls.length - 1]?.[2] ?? "")
      expect(lastOddsUrl).toContain("chart=wheel")
    } finally {
      replaceSpy.mockRestore()
    }
  })

  it("renders sortable Cup % in PlayoffOddsTable Summary (without Semis/Finals cols), Won pill, <0.1%, and legacy fallback on Wheel", async () => {
    const customSnapshot: PlayoffOddsSnapshot = {
      ...sampleSnapshot,
      championSlug: "kings",
      teams: sampleSnapshot.teams.map((t, i) => ({
        ...t,
        winCupPct: t.slug === "kings" ? 100 : i === 1 ? 0.04 : i === 2 ? 12.34 : 0,
      })),
    }

    await act(async () => {
      root.render(
        <PlayoffOddsTable
          snapshot={customSnapshot}
          selectedTeamSlug={null}
          onSelectTeam={() => {}}
        />
      )
    })

    // Header has Cup % inside Summary, and NO Semis % or Finals % columns
    const headerTexts = Array.from(container.querySelectorAll("thead th")).map((th) => th.textContent?.trim() ?? "")
    expect(headerTexts).toContain("Cup %")
    expect(headerTexts.some((t) => /semis/i.test(t))).toBe(false)
    expect(headerTexts.some((t) => /finals/i.test(t))).toBe(false)

    // Summary colSpans updated to 5 (mobile) and 6 (desktop)
    const summaryHeaders = Array.from(container.querySelectorAll("thead th")).filter(
      (th) => th.textContent?.trim() === "Summary"
    )
    expect(summaryHeaders.map((th) => Number(th.getAttribute("colspan"))).sort()).toEqual([5, 6])

    // Won pill, <0.1%, and 12.3% rendered
    expect(container.textContent).toContain("Won")
    expect(container.textContent).toContain("<0.1%")
    expect(container.textContent).toContain("12.3%")

    // Sorting by Cup % works
    const cupSortBtn = Array.from(container.querySelectorAll("thead button")).find(
      (b) => b.textContent?.trim() === "Cup %"
    ) as HTMLButtonElement
    expect(cupSortBtn).toBeTruthy()
    await act(async () => {
      cupSortBtn.click()
    })
    const firstRowText = container.querySelector("tbody tr")?.textContent ?? ""
    expect(firstRowText).toContain("Kings")

    // Legacy pre-v7 snapshot missing playoffRounds / roundPcts / winCupPct renders wheel fallback cleanly
    const legacySnap: PlayoffOddsSnapshot = {
      ...sampleSnapshot,
      seasonId: "legacy-pre-v7-season",
      playoffRounds: undefined,
      championSlug: undefined,
      teams: sampleSnapshot.teams.map((t) => ({
        ...t,
        roundPcts: undefined,
        winCupPct: undefined,
      })),
    }
    await act(async () => {
      root.render(
        <PlayoffOddsView season="legacy-pre-v7-season" initialChart="wheel" initialData={legacySnap} />
      )
    })
    expect(container.textContent).toContain("Championship wheel is unavailable for this season snapshot.")
    expect(container.textContent).not.toContain("NaN")
  })

  it("keeps desktop Championship odds list mounted on row hover/focus and lets View team button click succeed after focusing a wheel slice", async () => {
    await act(async () => {
      root.render(
        <PlayoffOddsView season="bash-2026-2027" initialChart="wheel" initialData={sampleSnapshot} />
      )
    })

    // Focus/hover a row in the desktop Championship odds list: list must stay mounted (not unmount under pointer/focus)
    const desktopList = container.querySelector('[data-wheel-desktop-list]') as HTMLElement
    expect(desktopList).toBeTruthy()
    const listButtonsBefore = Array.from(desktopList.querySelectorAll("button"))
    expect(listButtonsBefore.length).toBe(4)

    await act(async () => {
      listButtonsBefore[0].dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    })
    // List stays mounted with all 4 team rows AND focused breakdown card is visible
    expect(container.querySelector('[data-wheel-desktop-list]')?.querySelectorAll("button").length).toBe(4)
    expect(container.textContent).toContain("View team breakdown")

    // Focusing an SVG slice then blurring it to click "View team" must NOT unmount the button before onClick fires
    const kingsSlice = container.querySelector('[data-wheel-slice="winCup:kings"]') as SVGGElement
    await act(async () => {
      kingsSlice.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    })
    const viewTeamBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("View team breakdown")
    ) as HTMLButtonElement
    expect(viewTeamBtn).toBeTruthy()
    await act(async () => {
      kingsSlice.dispatchEvent(new FocusEvent("focusout", { bubbles: true }))
    })
    // Button must STILL be mounted after slice blur so clicking it drills into TeamOddsPanel
    const stillMountedBtn = Array.from(container.querySelectorAll("button")).find((b) =>
      b.textContent?.includes("View team breakdown")
    ) as HTMLButtonElement
    expect(stillMountedBtn).toBeTruthy()
    await act(async () => {
      stillMountedBtn.click()
    })
    expect(container.textContent).toContain("Projected Seed")
  })

  it("shows a MoneyPuck-style floating slice odds callout on slice hover/focus and dismisses it on Escape or team-list focus", async () => {
    await act(async () => {
      root.render(
        <PlayoffOddsView season="bash-2026-2027" initialChart="wheel" initialData={sampleSnapshot} />
      )
    })

    // No slice callout shown before hovering/focusing a slice
    expect(container.querySelector("[data-wheel-slice-tooltip]")).toBeNull()

    // Focus/hover Kings Win Cup slice -> callout appears with team + round + exact percentage
    const kingsCupSlice = container.querySelector('[data-wheel-slice="winCup:kings"]') as SVGGElement
    expect(kingsCupSlice).toBeTruthy()
    await act(async () => {
      kingsCupSlice.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    })
    const kingsTeam = sampleSnapshot.teams.find((t) => t.slug === "kings")!
    const yetisTeam = sampleSnapshot.teams.find((t) => t.slug === "yetis")!
    const cupTooltip = container.querySelector('[data-wheel-slice-tooltip="winCup:kings"]') as HTMLElement
    expect(cupTooltip).toBeTruthy()
    expect(cupTooltip.textContent).toContain("Odds Kings win BASH Cup:")
    expect(cupTooltip.textContent).toContain(`${(kingsTeam.winCupPct ?? 0).toFixed(1)}%`)

    // Moving to Yetis Make Playoffs slice immediately updates the callout
    const yetisPoSlice = container.querySelector('[data-wheel-slice="makePlayoffs:yetis"]') as SVGGElement
    expect(yetisPoSlice).toBeTruthy()
    await act(async () => {
      yetisPoSlice.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    })
    const poTooltip = container.querySelector('[data-wheel-slice-tooltip="makePlayoffs:yetis"]') as HTMLElement
    expect(poTooltip).toBeTruthy()
    expect(poTooltip.textContent).toContain("Odds Yetis make playoffs:")
    expect(poTooltip.textContent).toContain(`${(yetisTeam.roundPcts?.makePlayoffs ?? 0).toFixed(1)}%`)

    // Pressing Escape dismisses the slice callout (WCAG 1.4.13)
    const wheelSection = container.querySelector('section[aria-label="Championship probability wheel"]') as HTMLElement
    await act(async () => {
      wheelSection.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    })
    expect(container.querySelector("[data-wheel-slice-tooltip]")).toBeNull()

    // Focusing a slice then focusing a team row in the desktop list clears the slice callout
    await act(async () => {
      kingsCupSlice.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    })
    expect(container.querySelector('[data-wheel-slice-tooltip="winCup:kings"]')).toBeTruthy()
    const firstListBtn = container.querySelector('[data-wheel-desktop-list] button') as HTMLButtonElement
    await act(async () => {
      firstListBtn.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    })
    expect(container.querySelector("[data-wheel-slice-tooltip]")).toBeNull()

    // Mobile focus strip renders a close (X) button instead of "View team" and clears selection on click
    const clearBtn = container.querySelector('button[aria-label^="Clear "]') as HTMLButtonElement
    expect(clearBtn).toBeTruthy()
    await act(async () => {
      clearBtn.click()
    })
    expect(container.querySelector('button[aria-label^="Clear "]')).toBeNull()
  })

  it("handles completed champion wheel, document Escape on mouse hover, touch tap/pointercancel recovery, Wheel What-If, and reactive StandingsContent searchParams sync", async () => {
    // 1. Completed champion wheel: center shows Won / Champion, tooltip uses w-max and completed champion copy
    const completedChampSnap: PlayoffOddsSnapshot = {
      ...sampleSnapshot,
      seasonId: "completed-champ-wheel-test",
      seasonStatus: "completed",
      gamesRemaining: 0,
      championSlug: "kings",
      teams: sampleSnapshot.teams.map((t) => ({
        ...t,
        winCupPct: t.slug === "kings" ? 100 : 0,
        roundPcts: {
          makePlayoffs: t.slug === "kings" || t.slug === "yetis" ? 100 : 0,
          winCup: t.slug === "kings" ? 100 : 0,
        },
      })),
    }
    await act(async () => {
      root.render(
        <PlayoffOddsView
          season="completed-champ-wheel-test"
          initialChart="wheel"
          initialData={completedChampSnap}
        />
      )
    })
    expect(container.textContent).toContain("Champion")
    expect(container.textContent).toContain("Won")

    // Mouse hover slice -> callout appears with w-max & champion copy, and document-level Escape dismisses it even with focus outside section
    const champCupSlice = container.querySelector('[data-wheel-slice="winCup:kings"]') as SVGGElement
    await act(async () => {
      const enterEvt = new MouseEvent("pointerover", { bubbles: true })
      Object.defineProperty(enterEvt, "pointerType", { value: "mouse" })
      champCupSlice.dispatchEvent(enterEvt)
    })
    const champTooltip = container.querySelector('[data-wheel-slice-tooltip="winCup:kings"]') as HTMLElement
    expect(champTooltip).toBeTruthy()
    expect(champTooltip.className).toContain("w-max")
    expect(champTooltip.textContent).toContain("Kings won the BASH Cup:")
    expect(champTooltip.textContent).toContain("100%")

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    })
    expect(container.querySelector("[data-wheel-slice-tooltip]")).toBeNull()

    // 2. Touch tap-to-toggle + pointercancel recovery on active wheel
    await act(async () => {
      root.render(
        <PlayoffOddsView season="bash-2026-2027" initialChart="wheel" initialData={sampleSnapshot} />
      )
    })
    const activeCupSlice = container.querySelector('[data-wheel-slice="winCup:kings"]') as SVGGElement
    const wheelSvg = container.querySelector('svg[role="group"]') as SVGSVGElement
    expect(wheelSvg).toBeTruthy()
    expect(activeCupSlice.getAttribute("class")).toContain("focus-visible")

    // Touch tap opens slice callout without drilling into TeamOddsPanel
    await act(async () => {
      const pd = new MouseEvent("pointerdown", { bubbles: true })
      Object.defineProperty(pd, "pointerType", { value: "touch" })
      activeCupSlice.dispatchEvent(pd)
      activeCupSlice.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
      activeCupSlice.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    })
    expect(container.querySelector('[data-wheel-slice-tooltip="winCup:kings"]')).toBeTruthy()
    expect(container.textContent).not.toContain("Projected Seed")

    // Hovering a different team in PlayoffOddsTable then returning to Kings must NOT resurrect stale slice callout
    const tableRows = Array.from(container.querySelectorAll<HTMLTableRowElement>("tbody tr"))
    const yetisRow = tableRows.find((r) => r.textContent?.includes("Yetis"))!
    const kingsRow = tableRows.find((r) => r.textContent?.includes("Kings"))!
    await act(async () => {
      yetisRow.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
    })
    expect(container.querySelector("[data-wheel-slice-tooltip]")).toBeNull()
    await act(async () => {
      kingsRow.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }))
    })
    expect(container.querySelector("[data-wheel-slice-tooltip]")).toBeNull()
    await act(async () => {
      kingsRow.dispatchEvent(new MouseEvent("mouseout", { bubbles: true }))
    })

    // Re-tap to open then second touch tap on same slice toggles callout off
    await act(async () => {
      const pd = new MouseEvent("pointerdown", { bubbles: true })
      Object.defineProperty(pd, "pointerType", { value: "touch" })
      activeCupSlice.dispatchEvent(pd)
      activeCupSlice.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    })
    expect(container.querySelector('[data-wheel-slice-tooltip="winCup:kings"]')).toBeTruthy()
    await act(async () => {
      const pd = new MouseEvent("pointerdown", { bubbles: true })
      Object.defineProperty(pd, "pointerType", { value: "touch" })
      activeCupSlice.dispatchEvent(pd)
      activeCupSlice.dispatchEvent(new MouseEvent("click", { bubbles: true }))
    })
    expect(container.querySelector("[data-wheel-slice-tooltip]")).toBeNull()

    // Abandoned touch followed by pointercancel must NOT block subsequent keyboard focusin
    await act(async () => {
      const pd = new MouseEvent("pointerdown", { bubbles: true })
      Object.defineProperty(pd, "pointerType", { value: "touch" })
      activeCupSlice.dispatchEvent(pd)
      wheelSvg.dispatchEvent(new Event("pointercancel", { bubbles: true }))
    })
    await act(async () => {
      activeCupSlice.dispatchEvent(new FocusEvent("focusin", { bubbles: true }))
    })
    expect(container.querySelector('[data-wheel-slice-tooltip="winCup:kings"]')).toBeTruthy()

    // 3. Active What-If with Wheel view preserves clock order and shows What-If note
    const regButtons = Array.from(container.querySelectorAll("article button")).filter(
      (b) => b.textContent?.trim() === "Reg"
    ) as HTMLButtonElement[]
    expect(regButtons.length).toBeGreaterThan(0)
    await act(async () => {
      regButtons[0].click()
    })
    expect(container.textContent).toContain("Reflects active What-If scenario.")
    expect(container.querySelector('[data-wheel-ring="winCup"]')).toBeTruthy()

    // 4. StandingsContent preserves oddsChart="wheel" when Next.js updates searchParams on tab leave
    searchParamsState.season = "bash-2026-2027"
    searchParamsState.view = "odds"
    searchParamsState.chart = "wheel"
    searchParamsState.mode = "classic"
    const replaceStateSpy = vi.spyOn(window.history, "replaceState")
    const mockApiData = {
      games: [] as BashGame[],
      standings: [
        {
          slug: "kings",
          team: "Kings",
          gp: 2,
          w: 2,
          otw: 0,
          l: 0,
          otl: 0,
          gf: 10,
          ga: 4,
          gd: 6,
          pts: 6,
        },
      ] as Standing[],
      lastUpdated: "2026-11-29T00:00:00Z",
    }
    try {
      await act(async () => {
        root.render(
          <StandingsContent initialData={mockApiData} initialPlayoffOdds={sampleSnapshot} />
        )
      })
      const tabs = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
      const standingsTab = tabs.find((t) => t.textContent?.trim() === "Standings")!
      const oddsTab = tabs.find((t) => t.textContent?.trim() === "Playoff Odds")!

      // Leave Playoff Odds tab AND simulate Next.js App Router updating useSearchParams to strip chart/mode
      await act(async () => {
        standingsTab.click()
      })
      searchParamsState.view = null
      searchParamsState.chart = null
      searchParamsState.mode = null
      await act(async () => {
        root.render(
          <StandingsContent initialData={mockApiData} initialPlayoffOdds={sampleSnapshot} />
        )
      })

      // Return to Playoff Odds tab: preserved oddsChart="wheel" & oddsMode="classic" must restore!
      await act(async () => {
        oddsTab.click()
      })
      const lastUrl = String(replaceStateSpy.mock.calls.at(-1)?.[2] ?? "")
      expect(lastUrl).toContain("view=odds")
      expect(lastUrl).toContain("chart=wheel")
      expect(lastUrl).toContain("mode=classic")
    } finally {
      replaceStateSpy.mockRestore()
    }
  })

  it("downloads a 1440x1440 PNG of the Championship Wheel with BASH logo, week/date stamp, and inlined logos", async () => {
    await act(async () => {
      root.render(
        <PlayoffOddsView season="bash-2026-2027" initialChart="wheel" initialData={sampleSnapshot} />
      )
    })

    const downloadBtn = container.querySelector(
      'button[aria-label="Download Championship Wheel PNG"]'
    ) as HTMLButtonElement
    expect(downloadBtn).toBeTruthy()

    const capturedBlobs: Blob[] = []
    let capturedDownloadName = ""
    let capturedCanvasWidth = 0
    let capturedCanvasHeight = 0
    const drawImageSpy = vi.fn()
    const fillRectSpy = vi.fn()

    const origCreateObjectURL = URL.createObjectURL
    const origRevokeObjectURL = URL.revokeObjectURL
    const origImage = globalThis.Image
    const origGetContext = HTMLCanvasElement.prototype.getContext
    const origToBlob = HTMLCanvasElement.prototype.toBlob
    const origClick = HTMLAnchorElement.prototype.click

    const createUrlSpy = vi.fn((blob: Blob) => {
      capturedBlobs.push(blob)
      return `blob:wheel-export-${capturedBlobs.length}`
    })
    const revokeUrlSpy = vi.fn()
    URL.createObjectURL = createUrlSpy
    URL.revokeObjectURL = revokeUrlSpy

    class MockImage {
      decoding = ""
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_val: string) {
        queueMicrotask(() => this.onload?.())
      }
      decode() {
        return Promise.resolve()
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image

    HTMLCanvasElement.prototype.getContext = vi.fn(function (this: HTMLCanvasElement) {
      capturedCanvasWidth = this.width
      capturedCanvasHeight = this.height
      return {
        fillStyle: "",
        fillRect: fillRectSpy,
        drawImage: drawImageSpy,
      } as unknown as CanvasRenderingContext2D
    }) as unknown as typeof HTMLCanvasElement.prototype.getContext

    HTMLCanvasElement.prototype.toBlob = vi.fn(function (cb: BlobCallback, type?: string) {
      cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: type ?? "image/png" }))
    })

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { "Content-Type": "image/png" },
        })
      )
    )
    const anchorClickSpy = vi.fn(function (this: HTMLAnchorElement) {
      capturedDownloadName = this.download
    })
    HTMLAnchorElement.prototype.click = anchorClickSpy

    try {
      await act(async () => {
        downloadBtn.click()
        await new Promise<void>((r) => {
          setTimeout(r, 40)
        })
      })

      expect(createUrlSpy).toHaveBeenCalledTimes(2)
      expect(anchorClickSpy).toHaveBeenCalledTimes(1)
      expect(capturedDownloadName).toBe("bash-championship-wheel-bash-2026-2027.png")
      expect(capturedCanvasWidth).toBe(1440)
      expect(capturedCanvasHeight).toBe(1440)
      expect(fillRectSpy).toHaveBeenCalledWith(0, 0, 1440, 1440)
      expect(drawImageSpy).toHaveBeenCalledWith(expect.any(MockImage), 0, 0, 1440, 1440)

      const svgBlob = capturedBlobs[0]
      const pngBlob = capturedBlobs[1]
      expect(svgBlob?.type).toContain("image/svg+xml")
      expect(pngBlob?.type).toBe("image/png")

      const svgText = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result ?? ""))
        reader.onerror = () => reject(reader.error)
        reader.readAsText(svgBlob)
      })
      const now = new Date()
      const expectedDate = `${now.getMonth() + 1}/${now.getDate()}/${String(now.getFullYear()).slice(-2)}`
      expect(svgText).toContain('xmlns="http://www.w3.org/2000/svg"')
      expect(svgText).toContain('viewBox="0 0 720 720"')
      expect(svgText).toContain('width="720"')
      expect(svgText).toContain('height="720"')
      expect(svgText).toContain(".team-logo-artwork")
      expect(svgText).not.toContain("var(--")
      expect(svgText).toContain("data:image/png;base64,")
      expect(svgText).toContain('data-export-bash-logo="true"')
      expect(svgText).toContain('x="544"')
      expect(svgText).toContain('y="544"')
      expect(svgText).toContain('width="166"')
      expect(svgText).toContain('height="166"')
      expect(svgText).toContain('id="bash-export-grayscale"')
      expect(svgText).toContain('filter="url(#bash-export-grayscale)"')
      expect(svgText).toContain('opacity="0.35"')
      // Watermark must paint behind wheel slices so it never covers orbiting team logos
      expect(svgText.indexOf('data-export-bash-logo="true"')).toBeLessThan(svgText.indexOf("<path"))
      expect(svgText).toContain('data-export-as-of="true"')
      expect(svgText).toContain(">Data as of: Week ")
      expect(svgText).toContain('data-export-date="true"')
      expect(svgText).toContain('x="16"')
      expect(svgText).toContain(`>${expectedDate}</text>`)
      expect(fetchSpy).toHaveBeenCalledWith("/team-logos/bash_orange_transparent_1024.png")
    } finally {
      URL.createObjectURL = origCreateObjectURL
      URL.revokeObjectURL = origRevokeObjectURL
      globalThis.Image = origImage
      HTMLCanvasElement.prototype.getContext = origGetContext
      HTMLCanvasElement.prototype.toBlob = origToBlob
      HTMLAnchorElement.prototype.click = origClick
      fetchSpy.mockRestore()
    }
  })

  it("computes export as-of labels across Preseason, Week N, What-If, Playoffs, and Final states", () => {
    const baseGame: PlayoffSimGame = sampleSnapshot.regularGames[0]
    const preseasonSnap: PlayoffOddsSnapshot = {
      ...sampleSnapshot,
      gamesPlayed: 0,
      gamesRemaining: 10,
      championSlug: null,
      regularGames: [{ ...baseGame, status: "upcoming", date: "2026-10-10" }],
      timeline: [],
    }
    expect(computeExportAsOfLabel(preseasonSnap, false)).toBe("Data as of: Preseason")
    expect(computeExportAsOfLabel(preseasonSnap, true)).toBe("Data as of: Preseason (What-If)")

    // Two final games on Saturday & Sunday of the same week count as 1 week; next Saturday is Week 2
    const week2Snap: PlayoffOddsSnapshot = {
      ...sampleSnapshot,
      gamesRemaining: 6,
      championSlug: null,
      regularGames: [
        { ...baseGame, id: "g1", status: "final", date: "2026-10-10" },
        { ...baseGame, id: "g2", status: "final", date: "2026-10-11" },
        { ...baseGame, id: "g3", status: "final", date: "2026-10-17" },
      ],
    }
    expect(computeExportAsOfLabel(week2Snap, false)).toBe("Data as of: Week 2")
    expect(computeExportAsOfLabel(week2Snap, true)).toBe("Data as of: Week 2 (What-If)")

    const playoffsSnap: PlayoffOddsSnapshot = {
      ...week2Snap,
      gamesRemaining: 0,
      championSlug: null,
      playoffGames: [
        {
          id: "po1",
          date: "2026-12-05",
          awaySlug: "yetis",
          homeSlug: "loons",
          awayScore: 4,
          homeScore: 2,
          status: "final",
          bracketRound: "semifinal",
          seriesId: "sf-a",
          seriesGameNumber: 1,
        },
      ],
    }
    expect(computeExportAsOfLabel(playoffsSnap, false)).toBe("Data as of: Playoffs")

    const finalSnap: PlayoffOddsSnapshot = {
      ...playoffsSnap,
      championSlug: "yetis",
    }
    expect(computeExportAsOfLabel(finalSnap, false)).toBe("Data as of: Final")
  })

  it("falls back to href or strips unresolved logos and surfaces an alert if PNG export fails", async () => {
    await act(async () => {
      root.render(
        <PlayoffOddsView season="bash-2026-2027" initialChart="wheel" initialData={sampleSnapshot} />
      )
    })

    const downloadBtn = container.querySelector(
      'button[aria-label="Download Championship Wheel PNG"]'
    ) as HTMLButtonElement
    expect(downloadBtn).toBeTruthy()

    const capturedBlobs: Blob[] = []
    const origCreateObjectURL = URL.createObjectURL
    const origRevokeObjectURL = URL.revokeObjectURL
    const origImage = globalThis.Image
    const origGetContext = HTMLCanvasElement.prototype.getContext
    const origToBlob = HTMLCanvasElement.prototype.toBlob

    URL.createObjectURL = vi.fn((blob: Blob) => {
      capturedBlobs.push(blob)
      return `blob:wheel-err-${capturedBlobs.length}`
    })
    URL.revokeObjectURL = vi.fn()
    class MockImage {
      decoding = ""
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_val: string) {
        queueMicrotask(() => this.onload?.())
      }
      decode() {
        return Promise.resolve()
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () =>
        ({
          fillStyle: "",
          fillRect: vi.fn(),
          drawImage: vi.fn(),
        }) as unknown as CanvasRenderingContext2D
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext
    // Simulate canvas.toBlob returning null to trigger export error handling
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => cb(null))

    // Fail all logo fetches so fallback is attempted and unresolved <image> elements are stripped
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 404 }))

    try {
      await act(async () => {
        downloadBtn.click()
        await new Promise<void>((r) => {
          setTimeout(r, 40)
        })
      })

      const alertEl = container.querySelector('[role="alert"]')
      expect(alertEl?.textContent).toContain("Failed to encode Championship Wheel PNG")
      expect(downloadBtn.disabled).toBe(false)

      const svgBlob = capturedBlobs[0]
      expect(svgBlob).toBeTruthy()
      const svgText = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(String(reader.result ?? ""))
        reader.onerror = () => reject(reader.error)
        reader.readAsText(svgBlob)
      })
      // No unresolved external <image> URLs remain in the serialized SVG
      expect(svgText).not.toContain("<image")
    } finally {
      URL.createObjectURL = origCreateObjectURL
      URL.revokeObjectURL = origRevokeObjectURL
      globalThis.Image = origImage
      HTMLCanvasElement.prototype.getContext = origGetContext
      HTMLCanvasElement.prototype.toBlob = origToBlob
      fetchSpy.mockRestore()
    }
  })

  it("wires chart=wheel OpenGraph metadata on /playoff-odds and /standings?view=odds", async () => {
    const wheelMeta = await generatePlayoffOddsMetadata({
      searchParams: Promise.resolve({ chart: "wheel", season: "bash-2026-2027", mode: "full_strength" }),
    })
    expect(wheelMeta.title).toBe("Championship Odds")
    expect(wheelMeta.openGraph?.images).toEqual([
      {
        url: "/api/bash/og/playoff-odds?season=bash-2026-2027&mode=full_strength&chart=wheel",
        width: 1200,
        height: 630,
        alt: "BASH Championship Odds Wheel",
      },
    ])

    const defaultMeta = await generatePlayoffOddsMetadata({
      searchParams: Promise.resolve({}),
    })
    expect(defaultMeta.title).toBe("Playoff Odds")
    expect(defaultMeta.openGraph?.images).toEqual([
      {
        url: "/api/bash/og/playoff-odds",
        width: 1200,
        height: 630,
        alt: "Chance Will Make Playoffs",
      },
    ])

    const standingsWheelMeta = await generateStandingsMetadata({
      searchParams: Promise.resolve({ view: "odds", chart: "wheel" }),
    })
    expect(standingsWheelMeta.title).toBe("Championship Odds")
    expect(standingsWheelMeta.openGraph?.images).toEqual([
      {
        url: "/api/bash/og/playoff-odds?chart=wheel",
        width: 1200,
        height: 630,
        alt: "BASH Championship Odds Wheel",
      },
    ])
  })

  it("shares the Championship Wheel PNG via navigator.share, clipboard image copy, or download fallback", async () => {
    await act(async () => {
      root.render(
        <PlayoffOddsView season="bash-2026-2027" initialChart="wheel" initialData={sampleSnapshot} />
      )
    })

    const shareBtn = container.querySelector(
      'button[aria-label="Share Championship Wheel"]'
    ) as HTMLButtonElement
    expect(shareBtn).toBeTruthy()
    expect(shareBtn.textContent).toBe("Share")

    const origShare = navigator.share
    const origCanShare = navigator.canShare
    const origClipboard = navigator.clipboard
    const origClipboardItem = (globalThis as unknown as { ClipboardItem?: unknown }).ClipboardItem
    const origCreateObjectURL = URL.createObjectURL
    const origRevokeObjectURL = URL.revokeObjectURL
    const origImage = globalThis.Image
    const origGetContext = HTMLCanvasElement.prototype.getContext
    const origToBlob = HTMLCanvasElement.prototype.toBlob
    const origClick = HTMLAnchorElement.prototype.click

    URL.createObjectURL = vi.fn(() => "blob:wheel-share-test")
    URL.revokeObjectURL = vi.fn()
    class MockImage {
      decoding = ""
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_val: string) {
        queueMicrotask(() => this.onload?.())
      }
      decode() {
        return Promise.resolve()
      }
    }
    globalThis.Image = MockImage as unknown as typeof Image
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () =>
        ({
          fillStyle: "",
          fillRect: vi.fn(),
          drawImage: vi.fn(),
        }) as unknown as CanvasRenderingContext2D
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback, type?: string) =>
      cb(new Blob([new Uint8Array([137, 80, 78, 71])], { type: type ?? "image/png" }))
    )
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(
        new Response(new Uint8Array([137, 80, 78, 71]), {
          status: 200,
          headers: { "Content-Type": "image/png" },
        })
      )
    )
    const anchorClickSpy = vi.fn()
    HTMLAnchorElement.prototype.click = anchorClickSpy

    // 1. Native Web Share API with PNG File
    const shareSpy = vi.fn().mockResolvedValue(undefined)
    const canShareSpy = vi.fn().mockReturnValue(true)
    Object.defineProperty(navigator, "share", { value: shareSpy, configurable: true })
    Object.defineProperty(navigator, "canShare", { value: canShareSpy, configurable: true })

    try {
      await act(async () => {
        shareBtn.click()
        await new Promise<void>((r) => {
          setTimeout(r, 40)
        })
      })
      expect(canShareSpy).toHaveBeenCalledTimes(1)
      expect(shareSpy).toHaveBeenCalledTimes(1)
      const sharedFiles = shareSpy.mock.calls[0]?.[0]?.files as File[]
      expect(sharedFiles).toHaveLength(1)
      expect(sharedFiles[0].name).toBe("bash-championship-wheel-bash-2026-2027.png")
      expect(sharedFiles[0].type).toBe("image/png")

      // 2. Clipboard PNG image copy fallback when navigator.share is unavailable
      Object.defineProperty(navigator, "share", { value: undefined, configurable: true })
      Object.defineProperty(navigator, "canShare", { value: undefined, configurable: true })
      const writeSpy = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, "clipboard", {
        value: { write: writeSpy },
        configurable: true,
      })
      class MockClipboardItem {
        items: Record<string, Blob>
        constructor(items: Record<string, Blob>) {
          this.items = items
        }
      }
      ;(globalThis as unknown as { ClipboardItem: unknown }).ClipboardItem = MockClipboardItem

      await act(async () => {
        shareBtn.click()
        await new Promise<void>((r) => {
          setTimeout(r, 40)
        })
      })
      expect(writeSpy).toHaveBeenCalledTimes(1)
      expect(shareBtn.textContent).toBe("Copied")

      // 3. Universal download fallback when neither share nor clipboard.write is available
      Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true })
      await act(async () => {
        shareBtn.click()
        await new Promise<void>((r) => {
          setTimeout(r, 40)
        })
      })
      expect(anchorClickSpy).toHaveBeenCalledTimes(1)
    } finally {
      Object.defineProperty(navigator, "share", { value: origShare, configurable: true })
      Object.defineProperty(navigator, "canShare", { value: origCanShare, configurable: true })
      Object.defineProperty(navigator, "clipboard", { value: origClipboard, configurable: true })
      ;(globalThis as unknown as { ClipboardItem?: unknown }).ClipboardItem = origClipboardItem
      URL.createObjectURL = origCreateObjectURL
      URL.revokeObjectURL = origRevokeObjectURL
      globalThis.Image = origImage
      HTMLCanvasElement.prototype.getContext = origGetContext
      HTMLCanvasElement.prototype.toBlob = origToBlob
      HTMLAnchorElement.prototype.click = origClick
      fetchSpy.mockRestore()
    }
  })
})
