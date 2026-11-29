// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ConditionalFooter } from "@/components/conditional-footer"
import { ThirdBaseTimeMachine } from "@/components/thirdbase-time-machine"
import { metadata as thirdBaseMetadata, viewport as thirdBaseViewport } from "@/app/3rdbase/page"
import {
  sanitizeArchiveDeepLink,
  THIRDBASE_DEFAULT_PATH,
} from "@/lib/thirdbase-constants"
import { THIRDBASE_EXTERNAL_LINKS } from "@/lib/thirdbase-manifest"

const mockRoute = vi.hoisted(() => ({ pathname: "/3rdbase" }))
vi.mock("next/navigation", () => ({
  usePathname: () => mockRoute.pathname,
}))
vi.mock("@/components/site-footer", () => ({
  SiteFooter: () => <footer data-testid="site-footer">Footer</footer>,
}))
vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  mockRoute.pathname = "/3rdbase"
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  container = document.createElement("div")
  document.body.append(container)
  root = createRoot(container)
  window.history.replaceState(null, "", "/3rdbase")
})

afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("sanitizeArchiveDeepLink (?p= traversal & scheme protection)", () => {
  it("accepts valid bash archive paths and preserves whitelisted query params", () => {
    expect(sanitizeArchiveDeepLink("bash/jw/index.html")).toBe("bash/jw/index.html")
    expect(sanitizeArchiveDeepLink("bash/GameStats.asp?GID=100")).toBe("bash/GameStats.asp?GID=100")
    expect(sanitizeArchiveDeepLink("bash/jw/bash rulebook.htm")).toBe("bash/jw/bash rulebook.htm")
    expect(sanitizeArchiveDeepLink("bash/fb/ViewEntry.asp?Week=1&Entry=2")).toBe(
      "bash/fb/ViewEntry.asp?Week=1&Entry=2",
    )
    // Strips non-whitelisted params
    expect(sanitizeArchiveDeepLink("bash/GameStats.asp?GID=100&evil=1")).toBe(
      "bash/GameStats.asp?GID=100",
    )
  })

  it.each([
    "",
    "   ",
    "../package.json",
    "bash/../../etc/passwd",
    "bash/%2e%2e/secret",
    "javascript:alert(1)",
    "https://evil.example/bash/index.html",
    "//evil.example/bash/index.html",
    "data:text/html,<script>alert(1)</script>",
    "bash\\jw\\index.html",
    "_meta/external-links.json",
    "api/bash/admin/login",
  ])("rejects unsafe deep link %j and falls back to 1999 Home", (input) => {
    expect(sanitizeArchiveDeepLink(input)).toBe(THIRDBASE_DEFAULT_PATH)
  })
})

describe("ConditionalFooter suppression on /3rdbase", () => {
  it("hides SiteFooter on /3rdbase and /3rdbase/* but renders it on /about", async () => {
    const draftStatus = { status: null }
    mockRoute.pathname = "/3rdbase"
    await act(async () => {
      root.render(<ConditionalFooter initialDraftStatus={draftStatus} />)
    })
    expect(container.querySelector('[data-testid="site-footer"]')).toBeNull()

    mockRoute.pathname = "/3rdbase/raw/bash/index.html"
    await act(async () => {
      root.render(<ConditionalFooter initialDraftStatus={draftStatus} />)
    })
    expect(container.querySelector('[data-testid="site-footer"]')).toBeNull()

    mockRoute.pathname = "/about"
    await act(async () => {
      root.render(<ConditionalFooter initialDraftStatus={draftStatus} />)
    })
    expect(container.querySelector('[data-testid="site-footer"]')).not.toBeNull()
  })
})

describe("ThirdBaseTimeMachine shell", () => {
  it("renders a zero-JS sandboxed iframe without allow-scripts, allow-popups, allow-modals, or allow-top-navigation", async () => {
    await act(async () => {
      root.render(<ThirdBaseTimeMachine initialPath={THIRDBASE_DEFAULT_PATH} />)
    })

    const iframe = container.querySelector("iframe")
    expect(iframe).not.toBeNull()
    const sandbox = iframe!.getAttribute("sandbox") ?? ""
    expect(sandbox).toBe("allow-same-origin allow-forms allow-downloads")
    expect(sandbox).not.toContain("allow-scripts")
    expect(sandbox).not.toContain("allow-popups")
    expect(sandbox).not.toContain("allow-modals")
    expect(sandbox).not.toContain("allow-top-navigation")
    expect(iframe!.getAttribute("src")).toBe("/3rdbase/raw/bash/jw/index.html")
  })

  it("syncs ?p= via replaceState (never pushState) on iframe load and shows archived-rules strip on rule pages", async () => {
    const replaceSpy = vi.spyOn(window.history, "replaceState")
    const pushSpy = vi.spyOn(window.history, "pushState")

    await act(async () => {
      root.render(<ThirdBaseTimeMachine initialPath={THIRDBASE_DEFAULT_PATH} />)
    })

    const iframe = container.querySelector("iframe") as HTMLIFrameElement
    expect(container.textContent).not.toContain("Current Official Rulebook")

    // Simulate iframe navigating to an archived rulebook page
    const mockDoc = document.implementation.createHTMLDocument("Rules")
    Object.defineProperty(iframe, "contentDocument", {
      configurable: true,
      value: mockDoc,
    })
    Object.defineProperty(iframe, "contentWindow", {
      configurable: true,
      value: {
        location: {
          href: `${window.location.origin}/3rdbase/raw/bash/jw/rules.asp`,
          pathname: "/3rdbase/raw/bash/jw/rules.asp",
          search: "",
          hash: "",
        },
        history: { length: 2, back: vi.fn() },
      },
    })

    await act(async () => {
      iframe.dispatchEvent(new Event("load"))
    })

    expect(pushSpy).not.toHaveBeenCalled()
    expect(replaceSpy).toHaveBeenCalledWith(
      null,
      "",
      `/3rdbase?p=${encodeURIComponent("bash/jw/rules.asp")}`,
    )
    expect(container.textContent).toContain("Viewing archived rules")
    expect(container.querySelector('a[href="/rulebook"]')).not.toBeNull()
  })

  it("intercepts external link clicks inside the iframe and opens the 1999 Wayback modal dialog", async () => {
    const firstExternal = Object.values(THIRDBASE_EXTERNAL_LINKS)[0]
    expect(firstExternal).toBeDefined()

    await act(async () => {
      root.render(<ThirdBaseTimeMachine initialPath={THIRDBASE_DEFAULT_PATH} />)
    })

    const iframe = container.querySelector("iframe") as HTMLIFrameElement
    const mockDoc = document.implementation.createHTMLDocument("1999 Home")
    const link = mockDoc.createElement("a")
    link.setAttribute("href", `/3rdbase/raw/_external?id=${firstExternal.id}`)
    link.setAttribute("data-thirdbase-external", firstExternal.id)
    link.textContent = "Keelerkom"
    mockDoc.body.appendChild(link)

    Object.defineProperty(iframe, "contentDocument", {
      configurable: true,
      value: mockDoc,
    })
    Object.defineProperty(iframe, "contentWindow", {
      configurable: true,
      value: {
        location: {
          href: `${window.location.origin}/3rdbase/raw/bash/jw/index.html`,
          pathname: "/3rdbase/raw/bash/jw/index.html",
          search: "",
          hash: "",
        },
        history: { length: 1, back: vi.fn() },
      },
    })

    await act(async () => {
      iframe.dispatchEvent(new Event("load"))
    })

    await act(async () => {
      link.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))
    })

    // Radix Dialog renders in a portal on document.body
    expect(document.body.textContent).toContain("External 1990s Link")
    expect(document.body.textContent).toContain(firstExternal.url)
    const waybackAnchor = document.body.querySelector(
      `a[href="${firstExternal.waybackUrl}"]`,
    )
    expect(waybackAnchor).not.toBeNull()
    expect(waybackAnchor?.getAttribute("target")).toBe("_blank")
    expect(waybackAnchor?.getAttribute("rel")).toContain("noopener")
  })

  it("renders the dismissible mobile 1999 desktop banner and toggles Fit / 100%", async () => {
    await act(async () => {
      root.render(<ThirdBaseTimeMachine initialPath={THIRDBASE_DEFAULT_PATH} />)
    })

    expect(container.textContent).toContain("Smartphones didn’t exist in 1999")
    const dismissBtn = container.querySelector(
      'button[aria-label="Dismiss desktop recommendation"]',
    ) as HTMLButtonElement
    expect(dismissBtn).not.toBeNull()

    await act(async () => {
      dismissBtn.click()
    })
    expect(container.textContent).not.toContain("Smartphones didn’t exist in 1999")

    // Default scale is 100% (aria-pressed="false"); toggling switches to Fit
    const fitBtn = container.querySelector('button[aria-pressed]') as HTMLButtonElement
    expect(fitBtn.getAttribute("aria-pressed")).toBe("false")
    expect(fitBtn.textContent).toContain("100%")

    await act(async () => {
      fitBtn.click()
    })
    expect(fitBtn.getAttribute("aria-pressed")).toBe("true")
    expect(fitBtn.textContent).toContain("Fit")
  })

  it("handles _external fallback on iframe load by opening the modal and stepping iframe history back", async () => {
    const firstExternal = Object.values(THIRDBASE_EXTERNAL_LINKS)[0]
    const backSpy = vi.fn()

    await act(async () => {
      root.render(<ThirdBaseTimeMachine initialPath={THIRDBASE_DEFAULT_PATH} />)
    })

    const iframe = container.querySelector("iframe") as HTMLIFrameElement
    const mockDoc = document.implementation.createHTMLDocument("External")
    Object.defineProperty(iframe, "contentDocument", {
      configurable: true,
      value: mockDoc,
    })
    Object.defineProperty(iframe, "contentWindow", {
      configurable: true,
      value: {
        location: {
          href: `${window.location.origin}/3rdbase/raw/_external?id=${firstExternal.id}`,
          pathname: "/3rdbase/raw/_external",
          search: `?id=${firstExternal.id}`,
          hash: "",
          replace: vi.fn(),
        },
        history: { length: 2, back: backSpy },
      },
    })

    await act(async () => {
      iframe.dispatchEvent(new Event("load"))
    })

    expect(backSpy).toHaveBeenCalledTimes(1)
    expect(document.body.textContent).toContain("External 1990s Link")
    expect(document.body.textContent).toContain(firstExternal.url)
  })

  it("navigates the iframe via contentWindow.location.assign when clicking an exhibit pill", async () => {
    await act(async () => {
      root.render(<ThirdBaseTimeMachine initialPath={THIRDBASE_DEFAULT_PATH} />)
    })

    const iframe = container.querySelector("iframe") as HTMLIFrameElement
    const assignSpy = vi.fn()
    Object.defineProperty(iframe, "contentWindow", {
      configurable: true,
      value: {
        location: { assign: assignSpy },
      },
    })

    const statsBtn = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "90s Stats",
    )
    expect(statsBtn).toBeDefined()

    await act(async () => {
      statsBtn!.click()
    })

    expect(assignSpy).toHaveBeenCalledWith("/3rdbase/raw/bash/index.html")
  })

  it("recovers an already-complete SSR iframe on mount without waiting for a second load event", async () => {
    const replaceSpy = vi.spyOn(window.history, "replaceState")
    const mockDoc = document.implementation.createHTMLDocument("GameStats")
    Object.defineProperty(mockDoc, "readyState", {
      configurable: true,
      value: "complete",
    })

    const origDesc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentDocument")
    const origWinDesc = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow")
    Object.defineProperty(HTMLIFrameElement.prototype, "contentDocument", {
      configurable: true,
      get: () => mockDoc,
    })
    Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", {
      configurable: true,
      get: () => ({
        location: {
          href: `${window.location.origin}/3rdbase/raw/bash/GameStats.asp?GID=100`,
          pathname: "/3rdbase/raw/bash/GameStats.asp",
          search: "?GID=100",
          hash: "",
        },
        history: { length: 1, back: vi.fn() },
      }),
    })

    try {
      await act(async () => {
        root.render(<ThirdBaseTimeMachine initialPath="bash/gamestats.asp?gid=100" />)
      })

      expect(replaceSpy).toHaveBeenCalledWith(
        null,
        "",
        `/3rdbase?p=${encodeURIComponent("bash/GameStats.asp?GID=100")}`,
      )
    } finally {
      if (origDesc) Object.defineProperty(HTMLIFrameElement.prototype, "contentDocument", origDesc)
      if (origWinDesc) Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", origWinDesc)
    }
  })

  it("exports robots noindex and explicitly overrides root viewport maximumScale on /3rdbase", () => {
    expect(thirdBaseMetadata.robots).toEqual({ index: false, follow: false })
    expect(Object.prototype.hasOwnProperty.call(thirdBaseViewport, "maximumScale")).toBe(true)
    expect(thirdBaseViewport.maximumScale).toBeUndefined()
  })
})
