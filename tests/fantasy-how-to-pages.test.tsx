import { isValidElement } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type CacheCall = { keys: string[]; options: { revalidate: number; tags: string[] } }
const cached = vi.hoisted((): CacheCall[] => [])
vi.mock("next/cache", async (original) => ({
  ...(await original<typeof import("next/cache")>()),
  revalidateTag: vi.fn(),
  unstable_cache: <T,>(fn: T, keys: string[], options: CacheCall["options"]) => {
    cached.push({ keys, options })
    return fn
  },
}))
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND")
  },
  useRouter: () => ({ prefetch: vi.fn() }),
}))

import FantasyHowToPage, { generateMetadata as generateHowToMetadata } from "@/app/fantasy/how-to/page"
import FantasyPickemHowToPage from "@/app/fantasy/pickem/how-to/page"
import { FantasyHowToPageView, type FantasyHowToPageData } from "@/components/fantasy/how-to-page-view"
import { DEFAULT_FANTASY_CONFIG } from "@/lib/fantasy/config"
import { saveFantasyConfig } from "@/lib/fantasy/season"
import "@/lib/cached-page-data"
import { setupSeason } from "./factories/setupSeason"

const LAUNCH = new Date("2026-11-04T12:00:00-08:00")

function propsOf(node: unknown, type: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(node)) return node.map((child) => propsOf(child, type)).find(Boolean)
  if (!isValidElement<Record<string, unknown>>(node)) return undefined
  return node.type === type ? node.props : propsOf(node.props.children, type)
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: LAUNCH })
})

afterEach(() => {
  vi.useRealTimers()
})

describe("Fantasy & Pick'em standalone How-To routes", () => {
  it("registers the fantasy-how-to-data-v1 cache wrapper with 30s TTL and fantasy tag", () => {
    const call = cached.find(({ keys }) => keys.includes("fantasy-how-to-data-v1"))
    expect(call?.options.revalidate).toBe(30)
    expect(call?.options.tags).toContain("fantasy")
  })

  it("falls back cleanly to default rules when no contest is active", async () => {
    await setupSeason({ isCurrent: true })

    const fantasyTree = await FantasyHowToPage({ searchParams: Promise.resolve({}) })
    const props = propsOf(fantasyTree, FantasyHowToPageView) as { data: FantasyHowToPageData; initialGame: string }

    expect(props.initialGame).toBe("fantasy")
    expect(props.data).toEqual({
      config: DEFAULT_FANTASY_CONFIG,
      contest: null,
      multipleContests: false,
      registrationOpen: false,
      hasLiveContest: false,
    })

    const pickemTree = await FantasyPickemHowToPage({ searchParams: Promise.resolve({}) })
    const pickemProps = propsOf(pickemTree, FantasyHowToPageView) as { data: FantasyHowToPageData; initialGame: string }
    expect(pickemProps.initialGame).toBe("pickem")
    expect(pickemProps.data.config).toEqual(DEFAULT_FANTASY_CONFIG)
  })

  it("loads the active contest's live config and supports ?tab=pickem and ?contest=", async () => {
    const { season } = await setupSeason({ isCurrent: true })
    const custom = {
      ...DEFAULT_FANTASY_CONFIG,
      weights: {
        ...DEFAULT_FANTASY_CONFIG.weights,
        skater: { ...DEFAULT_FANTASY_CONFIG.weights.skater, goal: 15 },
      },
    }
    await saveFantasyConfig(season.id, "regular", DEFAULT_FANTASY_CONFIG, LAUNCH)
    await saveFantasyConfig(season.id, "playoffs", custom, LAUNCH)

    const tree = await FantasyHowToPage({ searchParams: Promise.resolve({ contest: "playoffs", tab: "pickem" }) })
    const props = propsOf(tree, FantasyHowToPageView) as { data: FantasyHowToPageData; initialGame: string }

    expect(props.initialGame).toBe("pickem")
    expect(props.data.contest).toBe("playoffs")
    expect(props.data.multipleContests).toBe(true)
    expect(props.data.hasLiveContest).toBe(true)
    expect(props.data.registrationOpen).toBe(true)
    expect(props.data.config.weights.skater.goal).toBe(15)
  })

  it("supports ?game=pickem, dynamic metadata, and closed contests", async () => {
    const { season } = await setupSeason({ isCurrent: true })
    await saveFantasyConfig(
      season.id,
      "regular",
      { ...DEFAULT_FANTASY_CONFIG, startsOn: "2026-10-01", endsOn: "2026-10-24" },
      LAUNCH
    )

    const tree = await FantasyHowToPage({ searchParams: Promise.resolve({ game: "pickem" }) })
    const props = propsOf(tree, FantasyHowToPageView) as { data: FantasyHowToPageData; initialGame: string }
    expect(props.initialGame).toBe("pickem")
    expect(props.data.hasLiveContest).toBe(true)
    expect(props.data.registrationOpen).toBe(false)

    expect((await generateHowToMetadata({ searchParams: Promise.resolve({ game: "pickem" }) })).title).toBe("How Pick'em Works")
    expect((await generateHowToMetadata({ searchParams: Promise.resolve({}) })).title).toBe("How Fantasy Works")
  })

  it("returns 404 when an invalid or unknown contest key is explicitly requested", async () => {
    await setupSeason({ isCurrent: true })

    await expect(FantasyHowToPage({ searchParams: Promise.resolve({ contest: "!!" }) })).rejects.toThrow("NEXT_NOT_FOUND")
    await expect(FantasyPickemHowToPage({ searchParams: Promise.resolve({ contest: "missing" }) })).rejects.toThrow("NEXT_NOT_FOUND")
  })
})
