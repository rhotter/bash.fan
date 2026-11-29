"use client"

import Link from "next/link"
import { useCallback, useEffect, useId, useRef, useState } from "react"
import {
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Info,
  Maximize2,
  Minimize2,
  X,
} from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  formatLegacyDisplayUrl,
  fromRawArchiveUrl,
  isArchivedRulebookPath,
  THIRDBASE_DEFAULT_PATH,
  THIRDBASE_EXHIBITS,
  THIRDBASE_EXTRAS,
  THIRDBASE_RAW_PREFIX,
  toRawArchiveUrl,
  type ThirdBaseNavItem,
} from "@/lib/thirdbase-constants"
import {
  getThirdBaseExternalLink,
  type ThirdBaseExternalLink,
} from "@/lib/thirdbase-manifest"

const LEGACY_DESKTOP_WIDTH = 1100
const COMPACT_TOOLBAR_BREAKPOINT = 768 // matches Tailwind `md:` where compact toolbar switches to desktop pills
const WELCOME_DISMISSED_STORAGE_KEY = "bash-3rdbase-welcome-dismissed"
const LIGHT_DISMISS_DIALOG_ATTRS: Record<string, string> = { closedby: "any" }

interface OriginLike {
  isSameOrigin(other: OriginLike): boolean
}

interface OriginConstructor {
  from(value: unknown): OriginLike
}

function isSameOriginUrl(candidateHref: string): boolean {
  if (typeof window === "undefined") return false
  try {
    const candidate = new URL(candidateHref, window.location.href)
    const maybeOrigin = (globalThis as { Origin?: OriginConstructor }).Origin
    if (maybeOrigin && typeof maybeOrigin.from === "function") {
      return (
        candidate.origin !== "null" &&
        maybeOrigin.from(candidate.href).isSameOrigin(maybeOrigin.from(window.location.href))
      )
    }
    const current = new URL(window.location.href)
    return candidate.origin !== "null" && candidate.origin === current.origin
  } catch {
    return false
  }
}

function findMatchingSelectValue(archivePath: string): string {
  const lower = archivePath.split("#")[0]?.toLowerCase() ?? ""
  const exhibit = THIRDBASE_EXHIBITS.find((e) => e.path.toLowerCase() === lower)
  if (exhibit) return exhibit.path
  const extra = THIRDBASE_EXTRAS.find((e) => !e.download && e.path.toLowerCase() === lower)
  if (extra) return extra.path
  return ""
}

export function ThirdBaseTimeMachine({ initialPath }: { initialPath: string }) {
  const [initialRawUrl] = useState(() => toRawArchiveUrl(initialPath))
  const [currentPath, setCurrentPath] = useState(initialPath)
  const [mobileNoticeDismissed, setMobileNoticeDismissed] = useState(false)
  const [mobileFit, setMobileFit] = useState(false)
  const [topOffset, setTopOffset] = useState(56)
  const [stageWidth, setStageWidth] = useState(0)
  const [externalModal, setExternalModal] = useState<ThirdBaseExternalLink | null>(null)
  const [welcomeReopened, setWelcomeReopened] = useState(false)

  const welcomeTitleId = useId()
  const shellRef = useRef<HTMLDivElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const iframeRef = useRef<HTMLIFrameElement | null>(null)
  const welcomeDialogRef = useRef<HTMLDialogElement | null>(null)
  const enterArchiveBtnRef = useRef<HTMLButtonElement | null>(null)
  const hasAutoOpenedWelcomeRef = useRef(false)
  const docCleanupRef = useRef<(() => void) | null>(null)
  const currentPathRef = useRef(currentPath)
  useEffect(() => {
    currentPathRef.current = currentPath
  }, [currentPath])

  const showArchivedRulesNotice = isArchivedRulebookPath(currentPath)
  const legacyDisplayUrl = formatLegacyDisplayUrl(currentPath)

  // Keep viewport-locked height exact even when SiteBanner mounts/dismisses or header resizes.
  // Uses layout-relative `offsetTop` (immune to window.scrollY), MutationObserver on the parent
  // container (catches SiteBanner unmounting even while <body> stays clamped to min-h-screen),
  // and ResizeObserver on <header> (tracks h-12 md:h-14 breakpoint changes).
  useEffect(() => {
    const measureTop = () => {
      const el = shellRef.current
      if (!el) return
      const next = Math.max(0, Math.min(240, Math.round(el.offsetTop)))
      setTopOffset((prev) => (prev !== next ? next : prev))
    }
    measureTop()
    window.addEventListener("resize", measureTop)

    let mutationObserver: MutationObserver | null = null
    const parentEl = shellRef.current?.parentElement ?? document.body
    if (typeof MutationObserver !== "undefined" && parentEl) {
      mutationObserver = new MutationObserver(() => {
        measureTop()
      })
      mutationObserver.observe(parentEl, { childList: true })
    }

    let headerObserver: ResizeObserver | null = null
    const headerEl = document.querySelector("header")
    if (typeof ResizeObserver !== "undefined" && headerEl) {
      headerObserver = new ResizeObserver(measureTop)
      headerObserver.observe(headerEl)
    }

    return () => {
      window.removeEventListener("resize", measureTop)
      mutationObserver?.disconnect()
      headerObserver?.disconnect()
    }
  }, [])

  // Track stage width for mobile Fit-to-width scaling
  useEffect(() => {
    const el = stageRef.current
    if (!el) return
    const updateWidth = () => setStageWidth(el.clientWidth)
    updateWidth()
    if (typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(updateWidth)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Clean up any delegated listener on unmount
  useEffect(() => {
    return () => {
      docCleanupRef.current?.()
      docCleanupRef.current = null
    }
  }, [])

  const triggerDownload = useCallback((archivePath: string) => {
    const a = document.createElement("a")
    a.href = toRawArchiveUrl(archivePath)
    a.download = archivePath.split("/").pop() ?? "download"
    document.body.appendChild(a)
    a.click()
    a.remove()
  }, [])

  const navigateToItem = useCallback(
    (item: ThirdBaseNavItem) => {
      if (item.download) {
        triggerDownload(item.path)
        return
      }
      const targetUrl = toRawArchiveUrl(item.path)
      const iframe = iframeRef.current
      if (!iframe) return
      try {
        if (iframe.contentWindow && iframe.contentWindow.location) {
          iframe.contentWindow.location.assign(targetUrl)
          return
        }
      } catch {
        // Fallback when contentWindow is inaccessible (e.g., jsdom tests)
      }
      iframe.src = targetUrl
    },
    [triggerDownload],
  )

  const handleMobileJump = useCallback(
    (value: string) => {
      if (!value) return
      const allItems = [...THIRDBASE_EXHIBITS, ...THIRDBASE_EXTRAS]
      const match = allItems.find((item) => item.path === value)
      if (match) navigateToItem(match)
    },
    [navigateToItem],
  )

  const handleCopyLink = useCallback(async () => {
    const url = typeof window !== "undefined" ? window.location.href : ""
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      toast.success("Archive link copied")
    } catch {
      toast.error("Could not copy link")
    }
  }, [])

  const handleCopyExternalUrl = useCallback(async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      toast.success("1999 URL copied")
    } catch {
      toast.error("Could not copy URL")
    }
  }, [])

  const syncIframeLocation = useCallback((win: Window) => {
    let href: string
    let pathname: string
    let search: string
    let hash: string
    try {
      href = win.location.href
      pathname = win.location.pathname
      search = win.location.search
      hash = win.location.hash
    } catch {
      return
    }

    if (!isSameOriginUrl(href)) return

    const archivePath = fromRawArchiveUrl(pathname, search, hash)
    if (!archivePath) return

    setCurrentPath(archivePath)

    const nextOuterUrl =
      archivePath.toLowerCase() === THIRDBASE_DEFAULT_PATH.toLowerCase()
        ? "/3rdbase"
        : `/3rdbase?p=${encodeURIComponent(archivePath)}`

    const currentOuterUrl = `${window.location.pathname}${window.location.search}`
    if (currentOuterUrl !== nextOuterUrl) {
      // Use replaceState (never pushState) to avoid the joint-session-history double-Back bug
      window.history.replaceState(null, "", nextOuterUrl)
    }
  }, [])

  const attachIframeListeners = useCallback(
    (doc: Document | null, win: Window | null) => {
      docCleanupRef.current?.()
      docCleanupRef.current = null

      const cleanups: Array<() => void> = []

      if (doc) {
        const onClick = (event: MouseEvent) => {
          const target = event.target as HTMLElement | null
          const anchor = target?.closest?.("a") as HTMLAnchorElement | null
          if (!anchor) return

          const externalIdAttr = anchor.getAttribute("data-thirdbase-external")
          let externalId = externalIdAttr

          if (!externalId) {
            const href = anchor.getAttribute("href") ?? ""
            if (href && isSameOriginUrl(href)) {
              try {
                const parsed = new URL(href, window.location.href)
                if (parsed.pathname.toLowerCase() === `${THIRDBASE_RAW_PREFIX}/_external`) {
                  externalId = parsed.searchParams.get("id")
                }
              } catch {
                // ignore unparseable href
              }
            }
          }

          if (!externalId) return
          const record = getThirdBaseExternalLink(externalId)
          if (!record) return

          event.preventDefault()
          event.stopPropagation()
          setExternalModal(record)
        }

        doc.addEventListener("click", onClick, true)
        cleanups.push(() => {
          try {
            doc.removeEventListener("click", onClick, true)
          } catch {
            // Ignore detached or cross-origin document cleanup errors
          }
        })
      }

      if (win && typeof win.addEventListener === "function") {
        const onHashChange = () => {
          syncIframeLocation(win)
        }
        win.addEventListener("hashchange", onHashChange)
        if (typeof win.removeEventListener === "function") {
          cleanups.push(() => {
            try {
              win.removeEventListener("hashchange", onHashChange)
            } catch {
              // Ignore detached or cross-origin window cleanup errors
            }
          })
        }
      }

      if (cleanups.length > 0) {
        docCleanupRef.current = () => {
          for (const cleanup of cleanups) cleanup()
        }
      }
    },
    [syncIframeLocation],
  )

  const handleIframeLoad = useCallback(() => {
    const iframe = iframeRef.current
    if (!iframe) return

    let win: Window | null
    let doc: Document | null
    try {
      win = iframe.contentWindow
      doc = iframe.contentDocument
    } catch {
      return
    }

    attachIframeListeners(doc, win)

    if (!win) return
    let href: string
    let pathname: string
    let search: string
    try {
      href = win.location.href
      pathname = win.location.pathname
      search = win.location.search
    } catch {
      return
    }

    if (!isSameOriginUrl(href)) return

    // Fallback interception when an external link navigated the iframe (e.g., Safari/WebKit)
    if (pathname.toLowerCase() === `${THIRDBASE_RAW_PREFIX}/_external`) {
      const params = new URLSearchParams(search)
      const record = getThirdBaseExternalLink(params.get("id"))
      if (record) {
        setExternalModal(record)
        try {
          if (win.history.length > 1) {
            win.history.back()
          } else {
            win.location.replace(toRawArchiveUrl(currentPathRef.current))
          }
        } catch {
          // ignore
        }
      }
      return
    }

    syncIframeLocation(win)
  }, [attachIframeListeners, syncIframeLocation])

  // Recover missed initial iframe `load` event if the SSR iframe finished loading before React hydrated.
  useEffect(() => {
    const iframe = iframeRef.current
    if (!iframe) return
    try {
      const doc = iframe.contentDocument
      const href = iframe.contentWindow?.location?.href ?? ""
      if (
        doc?.readyState === "complete" &&
        href &&
        isSameOriginUrl(href) &&
        new URL(href, window.location.href).pathname.toLowerCase().startsWith(`${THIRDBASE_RAW_PREFIX}/`)
      ) {
        handleIframeLoad()
      }
    } catch {
      // Ignore inaccessible iframe states
    }
  }, [handleIframeLoad])

  const openWelcomeDialog = useCallback((reopened: boolean) => {
    const dialog = welcomeDialogRef.current
    if (!dialog) return
    setWelcomeReopened(reopened)
    if (!dialog.open) {
      if (typeof dialog.showModal === "function") {
        dialog.showModal()
      } else {
        dialog.setAttribute("open", "")
      }
      enterArchiveBtnRef.current?.focus()
    }
  }, [])

  const handleWelcomeClose = useCallback(() => {
    const dialog = welcomeDialogRef.current
    if (dialog) {
      // Reset returnValue after close so subsequent Esc/light-dismiss closes never leak stale values.
      dialog.returnValue = ""
    }
    try {
      window.sessionStorage.setItem(WELCOME_DISMISSED_STORAGE_KEY, "1")
    } catch {
      // Ignore storage errors in restricted browsing contexts.
    }
    setWelcomeReopened(true)
  }, [])

  // Auto-open the welcome/archive notice once per browser session on entry.
  useEffect(() => {
    if (hasAutoOpenedWelcomeRef.current) return
    hasAutoOpenedWelcomeRef.current = true
    let dismissed = false
    try {
      dismissed = window.sessionStorage.getItem(WELCOME_DISMISSED_STORAGE_KEY) === "1"
    } catch {
      // Ignore storage errors in restricted browsing contexts.
    }
    if (!dismissed) {
      openWelcomeDialog(false)
    } else {
      setWelcomeReopened(true)
    }
  }, [openWelcomeDialog])

  // Light-dismiss fallback for browsers without native <dialog closedby="any"> support (e.g. Safari).
  useEffect(() => {
    const dialog = welcomeDialogRef.current
    if (!dialog) return
    if (
      typeof HTMLDialogElement === "undefined" ||
      "closedBy" in HTMLDialogElement.prototype
    ) {
      return
    }
    const isOutside = (e: PointerEvent) => {
      const r = dialog.getBoundingClientRect()
      return (
        e.clientX < r.left ||
        e.clientX > r.right ||
        e.clientY < r.top ||
        e.clientY > r.bottom
      )
    }
    let pressedOutside = false
    const onPointerDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return
      pressedOutside = isOutside(e)
    }
    const onPointerUp = (e: PointerEvent) => {
      if (e.pointerType === "mouse" && e.button !== 0) return
      if (pressedOutside && isOutside(e) && dialog.open) {
        if (typeof dialog.close === "function") {
          dialog.close("backdrop")
        } else {
          dialog.removeAttribute("open")
          handleWelcomeClose()
        }
      }
      pressedOutside = false
    }
    const onPointerCancel = () => {
      pressedOutside = false
    }
    dialog.addEventListener("pointerdown", onPointerDown)
    dialog.addEventListener("pointerup", onPointerUp)
    dialog.addEventListener("pointercancel", onPointerCancel)
    return () => {
      dialog.removeEventListener("pointerdown", onPointerDown)
      dialog.removeEventListener("pointerup", onPointerUp)
      dialog.removeEventListener("pointercancel", onPointerCancel)
    }
  }, [handleWelcomeClose])

  const activePathLower = currentPath.split("#")[0]?.toLowerCase() ?? ""
  const mobileScale =
    mobileFit && stageWidth > 0 && stageWidth < COMPACT_TOOLBAR_BREAKPOINT
      ? stageWidth / LEGACY_DESKTOP_WIDTH
      : 1
  const isScaled = mobileScale < 1

  const browseExtras = THIRDBASE_EXTRAS.filter((e) => !e.download)
  const downloadExtras = THIRDBASE_EXTRAS.filter((e) => e.download)

  return (
    <div
      ref={shellRef}
      style={{ height: `calc(100svh - ${topOffset}px)` }}
      className="flex flex-col overflow-hidden bg-background"
    >
      {/* Mobile-only dismissible 1999 desktop recommendation banner */}
      {!mobileNoticeDismissed && (
        <div
          role="note"
          className="flex sm:hidden items-center justify-between gap-2 border-b border-border bg-muted/80 px-3 py-1.5 text-[11px] leading-snug text-muted-foreground shrink-0"
        >
          <span>
            Smartphones didn&rsquo;t exist in 1999 &mdash; this 3rd Base archive is best viewed on desktop.
          </span>
          <button
            type="button"
            onClick={() => setMobileNoticeDismissed(true)}
            aria-label="Dismiss desktop recommendation"
            className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Slim Time Machine Toolbar */}
      <div
        role="toolbar"
        aria-label="BASH Circa 1999 navigation"
        className="shrink-0 border-b border-border bg-card/95 px-2 sm:px-4"
      >
        <div className="mx-auto flex h-10 max-w-6xl items-center gap-1.5 sm:gap-2">
          {/* Desktop Navigation (>= 768px) */}
          <div className="hidden md:flex items-center gap-1 min-w-0 flex-1 overflow-x-auto">
            <span className="hidden lg:inline-block text-xs font-semibold text-foreground shrink-0 pr-1.5 border-r border-border mr-0.5">
              BASH Circa 1999
            </span>

            {THIRDBASE_EXHIBITS.map((item) => {
              const isActive = activePathLower === item.path.toLowerCase()
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateToItem(item)}
                  aria-current={isActive ? "page" : undefined}
                  className={
                    "shrink-0 rounded-md px-2 py-1 text-xs font-medium transition-colors " +
                    (isActive
                      ? "bg-secondary text-foreground"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground")
                  }
                >
                  {item.label}
                </button>
              )
            })}

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  Extras
                  <ChevronDown className="h-3 w-3" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="w-56">
                <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">
                  Archived Pages
                </DropdownMenuLabel>
                {browseExtras.map((item) => (
                  <DropdownMenuItem
                    key={item.id}
                    onSelect={() => navigateToItem(item)}
                    className="text-xs cursor-pointer"
                  >
                    {item.label}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">
                  Legacy Downloads
                </DropdownMenuLabel>
                {downloadExtras.map((item) => (
                  <DropdownMenuItem
                    key={item.id}
                    onSelect={() => navigateToItem(item)}
                    className="text-xs cursor-pointer justify-between"
                  >
                    <span>{item.label}</span>
                    <Download className="h-3.5 w-3.5 text-muted-foreground" />
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>

            <span
              title={legacyDisplayUrl}
              className="hidden lg:inline-block ml-auto min-w-0 truncate rounded bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground"
            >
              {legacyDisplayUrl}
            </span>
          </div>

          {/* Mobile & Narrow Tablet Compact Navigation (< 768px) */}
          <div className="flex md:hidden items-center gap-1.5 flex-1 min-w-0">
            <select
              aria-label="Jump to archive section"
              value={findMatchingSelectValue(currentPath)}
              onChange={(e) => handleMobileJump(e.target.value)}
              className="h-7 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            >
              {!findMatchingSelectValue(currentPath) && (
                <option value="">Jump to…</option>
              )}
              <optgroup label="Main Exhibits">
                {THIRDBASE_EXHIBITS.map((item) => (
                  <option key={item.id} value={item.path}>
                    {item.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Extras">
                {browseExtras.map((item) => (
                  <option key={item.id} value={item.path}>
                    {item.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Legacy Downloads">
                {downloadExtras.map((item) => (
                  <option key={item.id} value={item.path}>
                    ↓ {item.label}
                  </option>
                ))}
              </optgroup>
            </select>

            <button
              type="button"
              onClick={() => setMobileFit((prev) => !prev)}
              aria-pressed={mobileFit}
              aria-label={mobileFit ? "Switch to 100% scrollable view" : "Fit 1990s page to screen width"}
              className={
                "inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-border px-2 text-[11px] font-medium transition-colors " +
                (mobileFit
                  ? "bg-secondary text-foreground"
                  : "bg-background text-muted-foreground hover:text-foreground")
              }
            >
              {mobileFit ? <Maximize2 className="h-3 w-3" /> : <Minimize2 className="h-3 w-3" />}
              {mobileFit ? "Fit" : "100%"}
            </button>
          </div>

          {/* Shared Actions: Copy Link & Info */}
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={handleCopyLink}
              aria-label="Copy link to current archive page"
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Copy className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Copy</span>
            </button>

            <button
              type="button"
              onClick={() => openWelcomeDialog(true)}
              aria-label="About BASH Circa 1999"
              className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <Info className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Info</span>
            </button>
          </div>
        </div>
      </div>

      {/* Contextual Archived-Rules Strip */}
      {showArchivedRulesNotice && (
        <div className="shrink-0 border-b border-border bg-muted/60 px-3 py-1.5 text-xs text-muted-foreground">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-2">
            <span>Viewing archived rules &mdash; may differ from current league play.</span>
            <Link
              href="/rulebook"
              className="shrink-0 font-semibold text-primary hover:underline underline-offset-2"
            >
              Current Official Rulebook &rarr;
            </Link>
          </div>
        </div>
      )}

      {/* Isolated Zero-JS 1990s Archive Iframe Stage */}
      <div ref={stageRef} className="relative flex-1 min-h-0 overflow-hidden bg-white">
        <iframe
          ref={iframeRef}
          src={initialRawUrl}
          title="1990s Bay Area Street Hockey 3rd Base Archive"
          sandbox="allow-same-origin allow-forms allow-downloads"
          onLoad={handleIframeLoad}
          style={
            isScaled
              ? {
                  width: `${LEGACY_DESKTOP_WIDTH}px`,
                  height: `${100 / mobileScale}%`,
                  transform: `scale(${mobileScale})`,
                  transformOrigin: "top left",
                }
              : undefined
          }
          className={isScaled ? "border-0 bg-white" : "h-full w-full border-0 bg-white"}
        />
      </div>

      {/* Welcome / Archive Info Modal Overlay (native <dialog> with light-dismiss + Safari fallback) */}
      <dialog
        ref={welcomeDialogRef}
        aria-labelledby={welcomeTitleId}
        onClose={handleWelcomeClose}
        {...LIGHT_DISMISS_DIALOG_ATTRS}
        className="m-auto w-[calc(100%-2rem)] max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-xl border border-border bg-background p-0 text-foreground shadow-xl backdrop:bg-black/55 backdrop:backdrop-blur-[2px]"
      >
        <form method="dialog" className="relative p-6 space-y-4">
          <div className="space-y-1 pr-7">
            <p className="font-mono text-xs text-muted-foreground">
              www.3rdbase.com &middot; 1991&ndash;2000
            </p>
            <h1
              id={welcomeTitleId}
              className="text-lg font-semibold tracking-tight text-foreground"
            >
              Welcome to BASH Circa 1999
            </h1>
          </div>

          <p className="text-sm leading-relaxed text-muted-foreground">
            We preserved BASH&rsquo;s original 1990s website to give current BASHers a look at where the league came from &mdash; originally built by{" "}
            <strong className="font-medium text-foreground">John Wilson</strong> (1999 portal, Legends &amp; Champions) and{" "}
            <strong className="font-medium text-foreground">Steve Paltiel</strong> (1991&ndash;2000 stats, game recaps &amp; 2000 Fantasy BASH), and archived by{" "}
            <strong className="font-medium text-foreground">Kevin Aylesworth</strong>.
          </p>

          <ul className="rounded-lg border border-border bg-muted/50 px-4 py-3 text-xs leading-relaxed text-muted-foreground space-y-2 list-disc pl-7">
            <li>
              <strong className="font-medium text-foreground">Best viewed on desktop:</strong> Smartphones didn&rsquo;t exist yet, so these original fixed-width 1990s layouts work best on a larger screen.
            </li>
            <li>
              <strong className="font-medium text-foreground">Archival adjustments:</strong> Personal email addresses and message-board IP addresses were silently removed for privacy; 8 missing 90s images were restored from the Wayback Machine; and Steve Paltiel&rsquo;s commented-out 1998&ndash;99 headlines are flagged and restored on the Stats Hub.
            </li>
            <li>
              <strong className="font-medium text-foreground">Read-only snapshot:</strong> Message board pages reflect 2016 &amp; 2020 snapshots. Legacy <span className="font-mono">.xlt</span> spreadsheets open in Microsoft Office Protected View.
            </li>
          </ul>

          <div className="flex flex-col-reverse gap-3 border-t border-border pt-3.5 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-[11px] leading-snug text-muted-foreground">
              Need an entry redacted or removed? Contact{" "}
              <a
                href="mailto:sf.bash.hockey@gmail.com"
                className="text-primary underline underline-offset-2 hover:no-underline"
              >
                sf.bash.hockey@gmail.com
              </a>
              .
            </p>
            <Button
              ref={enterArchiveBtnRef}
              type="submit"
              value="enter"
              size="sm"
              className="shrink-0"
            >
              {welcomeReopened ? "Back to 1999 Site" : "Explore the 1999 Site"}
            </Button>
          </div>

          <button
            type="submit"
            value="close"
            aria-label="Close archive notice"
            className="absolute top-4 right-4 rounded-xs p-1 text-muted-foreground opacity-70 transition-opacity hover:bg-muted hover:text-foreground hover:opacity-100 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2"
          >
            <X className="h-4 w-4" />
          </button>
        </form>
      </dialog>

      {/* External 1990s Link Interstitial Dialog */}
      <Dialog
        open={externalModal !== null}
        onOpenChange={(open) => {
          if (!open) setExternalModal(null)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>External 1990s Link</DialogTitle>
            <DialogDescription>
              This link points outside the preserved 3rd Base archive ({externalModal?.hostname}). Many 1990s domains have since expired or been repurposed by third parties, so direct navigation is disabled.
            </DialogDescription>
          </DialogHeader>

          {externalModal && (
            <div className="space-y-3 text-xs">
              <div>
                <div className="mb-1 font-medium text-foreground">Original 1999 URL</div>
                <div className="rounded-md border border-border bg-muted px-2.5 py-2 font-mono text-[11px] text-muted-foreground break-all">
                  {externalModal.url}
                </div>
              </div>
            </div>
          )}

          <DialogFooter className="flex-col sm:flex-row gap-2">
            {externalModal && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => handleCopyExternalUrl(externalModal.url)}
                >
                  <Copy className="mr-1.5 h-3.5 w-3.5" />
                  Copy URL
                </Button>
                <Button asChild size="sm">
                  <a
                    href={externalModal.waybackUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    View 1999 Wayback Snapshot
                    <ExternalLink className="ml-1.5 h-3.5 w-3.5" />
                  </a>
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
