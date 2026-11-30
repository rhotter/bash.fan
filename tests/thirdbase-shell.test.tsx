// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ConditionalFooter } from "@/components/conditional-footer"
import { ThirdBaseTimeMachine } from "@/components/thirdbase-time-machine"
import { metadata as thirdBaseMetadata, viewport as thirdBaseViewport } from "@/app/3rdbase/page"
import ThirdBaseOGImage, {
  alt as thirdBaseOgAlt,
  contentType as thirdBaseOgContentType,
  size as thirdBaseOgSize,
} from "@/app/3rdbase/opengraph-image"
import {
  fromRawArchiveUrl,
  sanitizeArchiveDeepLink,
  THIRDBASE_DEFAULT_PATH,
  toRawArchiveUrl,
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
  window.sessionStorage.clear()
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
    // Preserves Word-exported rulebook section anchors (colons, slashes, smart apostrophes, percent-encoding)
    expect(sanitizeArchiveDeepLink("bash/jw/bash rulebook.htm#_Rule_101:_Commissioners")).toBe(
      "bash/jw/bash rulebook.htm#_Rule_101:_Commissioners",
    )
    expect(sanitizeArchiveDeepLink("bash/jw/bash rulebook.htm#_Rule_213:_Tie-Breaking")).toBe(
      "bash/jw/bash rulebook.htm#_Rule_213:_Tie-Breaking",
    )
    expect(toRawArchiveUrl("bash/jw/bash rulebook.htm#_Rule_101:_Commissioners")).toBe(
      "/3rdbase/raw/bash/jw/bash%20rulebook.htm#_Rule_101:_Commissioners",
    )
    expect(
      fromRawArchiveUrl("/3rdbase/raw/bash/jw/bash%20rulebook.htm", "", "#_Rule_101:_Commissioners"),
    ).toBe("bash/jw/bash rulebook.htm#_Rule_101:_Commissioners")
    // Strips unsafe fragments containing HTML/script characters
    expect(sanitizeArchiveDeepLink("bash/jw/bash rulebook.htm#<script>alert(1)</script>")).toBe(
      "bash/jw/bash rulebook.htm",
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

  it("exports robots noindex, Open Graph/Twitter metadata, and explicitly overrides root viewport maximumScale on /3rdbase", () => {
    expect(thirdBaseMetadata.robots).toEqual({ index: false, follow: false })
    expect(thirdBaseMetadata.openGraph).toMatchObject({
      title: "BASH Circa 1999 (3rd Base)",
      type: "website",
    })
    expect(thirdBaseMetadata.twitter).toMatchObject({
      card: "summary_large_image",
      title: "BASH Circa 1999 (3rd Base)",
    })
    expect(Object.prototype.hasOwnProperty.call(thirdBaseViewport, "maximumScale")).toBe(true)
    expect(thirdBaseViewport.maximumScale).toBeUndefined()
  })

  it("generates a 1200x630 PNG Open Graph preview image using the 1999 BASH logo", async () => {
    expect(thirdBaseOgSize).toEqual({ width: 1200, height: 630 })
    expect(thirdBaseOgContentType).toBe("image/png")
    expect(thirdBaseOgAlt).toContain("BASH")

    const response = ThirdBaseOGImage()
    expect(response.status).toBe(200)
    expect(response.headers.get("content-type")).toContain("image/png")
    const bytes = new Uint8Array(await response.arrayBuffer())
    expect(bytes.length).toBeGreaterThan(1000)
    // PNG magic bytes: 89 50 4E 47
    expect(bytes[0]).toBe(0x89)
    expect(bytes[1]).toBe(0x50)
    expect(bytes[2]).toBe(0x4e)
    expect(bytes[3]).toBe(0x47)
  })

  it("auto-opens the welcome notice modal once per session and re-opens via Info button", async () => {
    const showModalSpy = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "")
    })
    const closeSpy = vi.fn(function (this: HTMLDialogElement, value?: string) {
      if (value !== undefined) this.returnValue = value
      this.removeAttribute("open")
      this.dispatchEvent(new Event("close"))
    })
    const origShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal")
    const origClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close")
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      value: showModalSpy,
    })
    Object.defineProperty(HTMLDialogElement.prototype, "close", {
      configurable: true,
      value: closeSpy,
    })

    try {
      await act(async () => {
        root.render(<ThirdBaseTimeMachine initialPath={THIRDBASE_DEFAULT_PATH} />)
      })

      const dialog = container.querySelector("dialog") as HTMLDialogElement
      expect(dialog).not.toBeNull()
      expect(showModalSpy).toHaveBeenCalledTimes(1)
      expect(dialog.open).toBe(true)
      expect(dialog.getAttribute("closedby")).toBe("any")
      expect(dialog.getAttribute("role")).toBeNull()
      expect(dialog.getAttribute("aria-modal")).toBeNull()

      const titleId = dialog.getAttribute("aria-labelledby")
      expect(titleId).toBeTruthy()
      const heading = document.getElementById(titleId!)
      expect(dialog.contains(heading)).toBe(true)
      expect(heading?.tagName).toBe("H1")
      expect(heading?.textContent).toContain("Welcome to BASH Circa 1999")
      expect(dialog.textContent).toContain("give current BASHers a look at where the league came from")
      expect(dialog.textContent).toContain("Best viewed on desktop")
      expect(dialog.textContent).toContain("Explore 1999 BASH")
      expect(dialog.textContent).not.toContain("Protected View")

      // Dismissing records sessionStorage and resets returnValue
      await act(async () => {
        dialog.close("enter")
      })
      expect(dialog.open).toBe(false)
      expect(dialog.returnValue).toBe("")
      expect(window.sessionStorage.getItem("bash-3rdbase-welcome-dismissed")).toBe("1")

      // Clicking Info re-opens the same modal with updated CTA copy
      const infoBtn = container.querySelector('button[aria-label="About BASH Circa 1999"]') as HTMLButtonElement
      expect(infoBtn).not.toBeNull()
      await act(async () => {
        infoBtn.click()
      })
      expect(showModalSpy).toHaveBeenCalledTimes(2)
      expect(dialog.open).toBe(true)
      expect(dialog.textContent).toContain("Back to 1999 BASH")

      // Verify <form method="dialog"> submit controls exist for both primary CTA and close icon
      const form = dialog.querySelector('form[method="dialog"]')
      expect(form).not.toBeNull()
      expect(form?.querySelector('button[type="submit"][value="enter"]')).not.toBeNull()
      expect(form?.querySelector('button[type="submit"][value="close"]')).not.toBeNull()

      // Remounting in the same session does NOT auto-open again
      await act(async () => {
        root.unmount()
      })
      root = createRoot(container)
      showModalSpy.mockClear()
      await act(async () => {
        root.render(<ThirdBaseTimeMachine initialPath={THIRDBASE_DEFAULT_PATH} />)
      })
      expect(showModalSpy).not.toHaveBeenCalled()
    } finally {
      if (origShowModal) {
        Object.defineProperty(HTMLDialogElement.prototype, "showModal", origShowModal)
      } else {
        Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal")
      }
      if (origClose) {
        Object.defineProperty(HTMLDialogElement.prototype, "close", origClose)
      } else {
        Reflect.deleteProperty(HTMLDialogElement.prototype, "close")
      }
    }
  })

  it("handles light-dismiss fallback (ignoring right-click, inside-to-outside drags, and pointercancel) and sessionStorage failures", async () => {
    const showModalSpy = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute("open", "")
    })
    const closeSpy = vi.fn(function (this: HTMLDialogElement, value?: string) {
      if (value !== undefined) this.returnValue = value
      this.removeAttribute("open")
      this.dispatchEvent(new Event("close"))
    })
    const origShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal")
    const origClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close")
    const origClosedBy = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "closedBy")
    Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
      configurable: true,
      value: showModalSpy,
    })
    Object.defineProperty(HTMLDialogElement.prototype, "close", {
      configurable: true,
      value: closeSpy,
    })
    if (origClosedBy) {
      Reflect.deleteProperty(HTMLDialogElement.prototype, "closedBy")
    }

    const storageError = new DOMException("Blocked", "SecurityError")
    const origSessionStorage = Object.getOwnPropertyDescriptor(window, "sessionStorage")
    const getItemSpy = vi.fn(() => {
      throw storageError
    })
    const setItemSpy = vi.fn(() => {
      throw storageError
    })
    Object.defineProperty(window, "sessionStorage", {
      configurable: true,
      value: {
        getItem: getItemSpy,
        setItem: setItemSpy,
        removeItem: vi.fn(),
        clear: vi.fn(),
        key: vi.fn(),
        length: 0,
      },
    })

    const makePointerEvent = (
      type: string,
      opts: { clientX: number; clientY: number; button?: number; pointerType?: string },
    ) => {
      const ev = new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        clientX: opts.clientX,
        clientY: opts.clientY,
        button: opts.button ?? 0,
      })
      Object.defineProperty(ev, "pointerType", { value: opts.pointerType ?? "mouse" })
      return ev
    }

    try {
      await act(async () => {
        root.render(<ThirdBaseTimeMachine initialPath={THIRDBASE_DEFAULT_PATH} />)
      })

      const dialog = container.querySelector("dialog") as HTMLDialogElement
      expect(dialog.open).toBe(true)
      vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
        left: 200,
        right: 700,
        top: 100,
        bottom: 600,
        width: 500,
        height: 500,
        x: 200,
        y: 100,
        toJSON: () => ({}),
      })

      // Right-clicking outside the dialog must NOT dismiss
      await act(async () => {
        dialog.dispatchEvent(makePointerEvent("pointerdown", { clientX: 50, clientY: 50, button: 2 }))
        dialog.dispatchEvent(makePointerEvent("pointerup", { clientX: 50, clientY: 50, button: 2 }))
      })
      expect(closeSpy).not.toHaveBeenCalled()
      expect(dialog.open).toBe(true)

      // Dragging from inside the dialog and releasing on the backdrop must NOT dismiss
      await act(async () => {
        dialog.dispatchEvent(makePointerEvent("pointerdown", { clientX: 300, clientY: 300, button: 0 }))
        dialog.dispatchEvent(makePointerEvent("pointerup", { clientX: 50, clientY: 50, button: 0 }))
      })
      expect(closeSpy).not.toHaveBeenCalled()

      // pointercancel resets pressedOutside so a later stray pointerup outside does NOT dismiss
      await act(async () => {
        dialog.dispatchEvent(makePointerEvent("pointerdown", { clientX: 50, clientY: 50, button: 0 }))
        dialog.dispatchEvent(makePointerEvent("pointercancel", { clientX: 50, clientY: 50, button: 0 }))
        dialog.dispatchEvent(makePointerEvent("pointerup", { clientX: 50, clientY: 50, button: 0 }))
      })
      expect(closeSpy).not.toHaveBeenCalled()

      // Primary mouse click outside the dialog rect dismisses cleanly even when sessionStorage throws
      await act(async () => {
        dialog.dispatchEvent(makePointerEvent("pointerdown", { clientX: 50, clientY: 50, button: 0 }))
        dialog.dispatchEvent(makePointerEvent("pointerup", { clientX: 50, clientY: 50, button: 0 }))
      })
      expect(closeSpy).toHaveBeenCalledWith("backdrop")
      expect(dialog.open).toBe(false)
      expect(getItemSpy).toHaveBeenCalled()
      expect(setItemSpy).toHaveBeenCalled()
    } finally {
      if (origShowModal) {
        Object.defineProperty(HTMLDialogElement.prototype, "showModal", origShowModal)
      } else {
        Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal")
      }
      if (origClose) {
        Object.defineProperty(HTMLDialogElement.prototype, "close", origClose)
      } else {
        Reflect.deleteProperty(HTMLDialogElement.prototype, "close")
      }
      if (origClosedBy) {
        Object.defineProperty(HTMLDialogElement.prototype, "closedBy", origClosedBy)
      }
      if (origSessionStorage) {
        Object.defineProperty(window, "sessionStorage", origSessionStorage)
      }
    }
  })

  it("intercepts relative _external links even when WHATWG Origin.from() rejects relative URLs", async () => {
    const firstExternal = Object.values(THIRDBASE_EXTERNAL_LINKS)[0]
    expect(firstExternal).toBeDefined()

    // Spec-accurate Origin.from(): parses absolute URLs only and throws TypeError on relative paths
    vi.stubGlobal("Origin", {
      from(value: unknown) {
        if (typeof value !== "string" || !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(value)) {
          throw new TypeError("Relative URL rejected by Origin.from")
        }
        const origin = new URL(value).origin
        return {
          _origin: origin,
          isSameOrigin(other: { _origin: string }) {
            return origin !== "null" && origin === other._origin
          },
        }
      },
    })

    await act(async () => {
      root.render(<ThirdBaseTimeMachine initialPath={THIRDBASE_DEFAULT_PATH} />)
    })

    const iframe = container.querySelector("iframe") as HTMLIFrameElement
    const mockDoc = document.implementation.createHTMLDocument("1999 Home")
    const link = mockDoc.createElement("a")
    // Intentionally omit data-thirdbase-external to exercise the relative-href fallback path
    link.setAttribute("href", `/3rdbase/raw/_external?id=${firstExternal.id}`)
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

    expect(document.body.textContent).toContain("External 1990s Link")
    expect(document.body.textContent).toContain(firstExternal.url)
  })

  it("syncs ?p= and toolbar URL on same-document iframe hashchange (e.g. rulebook anchors) and cleans up listener on unmount", async () => {
    const replaceSpy = vi.spyOn(window.history, "replaceState")
    await act(async () => {
      root.render(<ThirdBaseTimeMachine initialPath="bash/jw/bash rulebook.htm" />)
    })

    const iframe = container.querySelector("iframe") as HTMLIFrameElement
    const mockDoc = document.implementation.createHTMLDocument("BASH Rulebook")
    const winEvents = new EventTarget()
    const removeSpy = vi.spyOn(winEvents, "removeEventListener")
    const mockLocation = {
      href: `${window.location.origin}/3rdbase/raw/bash/jw/bash%20rulebook.htm`,
      pathname: "/3rdbase/raw/bash/jw/bash%20rulebook.htm",
      search: "",
      hash: "",
    }
    Object.defineProperty(iframe, "contentDocument", {
      configurable: true,
      value: mockDoc,
    })
    Object.defineProperty(iframe, "contentWindow", {
      configurable: true,
      value: {
        location: mockLocation,
        history: { length: 1, back: vi.fn() },
        addEventListener: winEvents.addEventListener.bind(winEvents),
        removeEventListener: winEvents.removeEventListener.bind(winEvents),
      },
    })

    await act(async () => {
      iframe.dispatchEvent(new Event("load"))
    })
    replaceSpy.mockClear()

    // Simulate clicking a same-document rulebook Table of Contents anchor
    mockLocation.hash = "#_Rule_101:_Commissioners"
    mockLocation.href = `${window.location.origin}/3rdbase/raw/bash/jw/bash%20rulebook.htm#_Rule_101:_Commissioners`
    await act(async () => {
      winEvents.dispatchEvent(new Event("hashchange"))
    })

    expect(replaceSpy).toHaveBeenCalledWith(
      null,
      "",
      `/3rdbase?p=${encodeURIComponent("bash/jw/bash rulebook.htm#_Rule_101:_Commissioners")}`,
    )
    expect(container.textContent).toContain(
      "www.3rdbase.com/bash/jw/bash rulebook.htm#_Rule_101:_Commissioners",
    )

    // Unmounting cleans up the hashchange listener
    await act(async () => {
      root.unmount()
    })
    expect(removeSpy).toHaveBeenCalledWith("hashchange", expect.any(Function))
    root = createRoot(container)
  })
})
