"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { ArrowRight, Check, ChevronRight, Download, Share2, X } from "lucide-react"
import { TeamLogo } from "@/components/team-logo"
import { resolveTeamColor } from "@/lib/chart-colors"
import { getTeamLogoUrl } from "@/lib/team-logos"
import { getTeamLogoColor } from "@/lib/team-logo-colors"
import { getOptimizedLogoUrl } from "@/lib/optimized-logo"
import { errorMessage } from "@/lib/api-errors"
import {
  annularSectorPath,
  computeLabelPlacement,
  computeRingRadii,
  computeWheelTeamOrder,
  formatWheelSlicePct,
  getRingSliceColors,
  polarToCartesian,
  resolveLogoAngles,
} from "@/lib/playoff-wheel-geometry"
import { cn } from "@/lib/utils"
import type { PlayoffOddsSnapshot, PlayoffRoundKey, TeamOddsRow } from "@/lib/playoff-odds-types"

const VIEWBOX_SIZE = 720
const PNG_EXPORT_SCALE = 2
const PNG_EXPORT_SIZE = VIEWBOX_SIZE * PNG_EXPORT_SCALE
const CX = VIEWBOX_SIZE / 2
const CY = VIEWBOX_SIZE / 2
const R_INNER = 52
const R_OUTER = 250
const RING_GAP = 2.5
const R_LOGO = 304
const LOGO_RADIUS = 23
const EXPORT_BASH_LOGO_URL = "/team-logos/bash_orange_transparent_1024.png"
const EXPORT_BASH_LOGO_WIDTH = 166
const EXPORT_BASH_LOGO_HEIGHT = 166
const EXPORT_BASH_LOGO_MARGIN = 10
const EXPORT_BASH_LOGO_OPACITY = "0.35"
const EXPORT_BASH_LOGO_X = VIEWBOX_SIZE - EXPORT_BASH_LOGO_MARGIN - EXPORT_BASH_LOGO_WIDTH
const EXPORT_BASH_LOGO_Y = VIEWBOX_SIZE - EXPORT_BASH_LOGO_MARGIN - EXPORT_BASH_LOGO_HEIGHT
const EXPORT_META_LEFT_X = 16
const EXPORT_AS_OF_Y = VIEWBOX_SIZE - 30
const EXPORT_DATE_BASELINE_Y = VIEWBOX_SIZE - 14

function formatSvgExportDate(date: Date): string {
  const month = date.getMonth() + 1
  const day = date.getDate()
  const year = String(date.getFullYear()).slice(-2)
  return `${month}/${day}/${year}`
}

function getIsoWeekMondayKey(dateStr: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null
  const [y, m, d] = dateStr.split("-").map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  const day = dt.getUTCDay()
  const diff = dt.getUTCDate() - day + (day === 0 ? -6 : 1)
  dt.setUTCDate(diff)
  return dt.toISOString().slice(0, 10)
}

export function computeExportAsOfLabel(
  snapshot: PlayoffOddsSnapshot,
  isWhatIfActive: boolean
): string {
  if (!isWhatIfActive && snapshot.gamesRemaining === 0) {
    if (snapshot.championSlug) return "Data as of: Final"
    if (snapshot.playoffGames?.some((g) => g.status === "final")) {
      return "Data as of: Playoffs"
    }
  }

  const weekKeys = new Set<string>()
  for (const g of snapshot.regularGames ?? []) {
    if (g.status !== "final") continue
    const wk = getIsoWeekMondayKey(g.date)
    if (wk) weekKeys.add(wk)
  }
  if (weekKeys.size === 0) {
    for (const pt of snapshot.timeline ?? []) {
      const wk = getIsoWeekMondayKey(pt.date)
      if (wk) weekKeys.add(wk)
    }
  }

  const base =
    weekKeys.size > 0 ? `Data as of: Week ${weekKeys.size}` : "Data as of: Preseason"
  return isWhatIfActive ? `${base} (What-If)` : base
}

const SVG_EXPORT_TOKEN_HEX: Record<string, string> = {
  "var(--card)": "#ffffff",
  "var(--border)": "#e2e5ea",
  "var(--foreground)": "#0f172a",
  "var(--muted-foreground)": "#475569",
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      if (typeof reader.result === "string") resolve(reader.result)
      else reject(new Error("Failed to read blob as data URL"))
    }
    reader.onerror = () => reject(reader.error ?? new Error("FileReader error"))
    reader.readAsDataURL(blob)
  })
}

async function serializeStandaloneWheelSvg(
  svgEl: SVGSVGElement,
  asOfLabel: string
): Promise<string> {
  const clone = svgEl.cloneNode(true) as SVGSVGElement
  if (!clone.hasAttribute("xmlns") && clone.namespaceURI !== "http://www.w3.org/2000/svg") {
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg")
  }
  clone.setAttribute("width", String(VIEWBOX_SIZE))
  clone.setAttribute("height", String(VIEWBOX_SIZE))
  clone.setAttribute("viewBox", `0 0 ${VIEWBOX_SIZE} ${VIEWBOX_SIZE}`)
  clone.removeAttribute("class")
  clone.setAttribute(
    "style",
    "font-family: Inter, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;"
  )

  // Replace CSS custom property references with sRGB hex so standalone SVG viewers render cleanly
  for (const el of clone.querySelectorAll("*")) {
    for (const attr of ["fill", "stroke"] as const) {
      const val = el.getAttribute(attr)
      if (val && val in SVG_EXPORT_TOKEN_HEX) {
        el.setAttribute(attr, SVG_EXPORT_TOKEN_HEX[val])
      }
    }
    const opacity = el.getAttribute("opacity")
    if (opacity !== null && Number(opacity) < 1) {
      el.setAttribute("opacity", "1")
    }
    el.removeAttribute("tabindex")
  }

  // Inline external logo assets as data URIs so the downloaded SVG works offline
  const imageEls = Array.from(clone.querySelectorAll("image"))
  const fetchCache = new Map<string, Promise<string | null>>()
  const fetchAsDataUrl = (url: string): Promise<string | null> => {
    const existing = fetchCache.get(url)
    if (existing) return existing
    const pending = fetch(url)
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => (blob ? blobToDataUrl(blob) : null))
      .catch(() => null)
    fetchCache.set(url, pending)
    return pending
  }

  const [, bashLogoDataUrl] = await Promise.all([
    Promise.all(
      imageEls.map(async (img) => {
        const exportSrc = img.getAttribute("data-export-src")
        img.removeAttribute("data-export-src")
        const fallbackHref = img.getAttribute("href") ?? img.getAttribute("xlink:href")
        const primaryHref = exportSrc ?? fallbackHref
        if (!primaryHref) {
          img.remove()
          return
        }
        if (primaryHref.startsWith("data:")) return

        let dataUrl = await fetchAsDataUrl(primaryHref)
        if (!dataUrl && fallbackHref && fallbackHref !== primaryHref) {
          dataUrl = fallbackHref.startsWith("data:")
            ? fallbackHref
            : await fetchAsDataUrl(fallbackHref)
        }
        if (dataUrl) {
          img.setAttribute("href", dataUrl)
          img.removeAttribute("xlink:href")
        } else {
          // Strip unresolved external <image> so blob: SVG never fails decode or taints <canvas>
          img.remove()
        }
      })
    ),
    fetchAsDataUrl(EXPORT_BASH_LOGO_URL),
  ])

  const svgNs = "http://www.w3.org/2000/svg"
  const defs = document.createElementNS(svgNs, "defs")
  const styleEl = document.createElementNS(svgNs, "style")
  styleEl.textContent =
    ".team-logo-artwork{filter:drop-shadow(-1px 0 0 #ffffff) drop-shadow(1px 0 0 #ffffff) drop-shadow(0 -1px 0 #ffffff) drop-shadow(0 1px 0 #ffffff);}.tabular-nums{font-variant-numeric:tabular-nums;}"
  defs.appendChild(styleEl)

  const grayscaleFilter = document.createElementNS(svgNs, "filter")
  grayscaleFilter.setAttribute("id", "bash-export-grayscale")
  const colorMatrix = document.createElementNS(svgNs, "feColorMatrix")
  colorMatrix.setAttribute("type", "saturate")
  colorMatrix.setAttribute("values", "0")
  grayscaleFilter.appendChild(colorMatrix)
  defs.appendChild(grayscaleFilter)

  const bgRect = document.createElementNS(svgNs, "rect")
  bgRect.setAttribute("x", "0")
  bgRect.setAttribute("y", "0")
  bgRect.setAttribute("width", String(VIEWBOX_SIZE))
  bgRect.setAttribute("height", String(VIEWBOX_SIZE))
  bgRect.setAttribute("fill", "#ffffff")

  clone.insertBefore(bgRect, clone.firstChild)
  clone.insertBefore(defs, clone.firstChild)

  if (bashLogoDataUrl) {
    const bashLogoEl = document.createElementNS(svgNs, "image")
    bashLogoEl.setAttribute("data-export-bash-logo", "true")
    bashLogoEl.setAttribute("href", bashLogoDataUrl)
    bashLogoEl.setAttribute("x", String(EXPORT_BASH_LOGO_X))
    bashLogoEl.setAttribute("y", String(EXPORT_BASH_LOGO_Y))
    bashLogoEl.setAttribute("width", String(EXPORT_BASH_LOGO_WIDTH))
    bashLogoEl.setAttribute("height", String(EXPORT_BASH_LOGO_HEIGHT))
    bashLogoEl.setAttribute("preserveAspectRatio", "xMidYMid meet")
    bashLogoEl.setAttribute("filter", "url(#bash-export-grayscale)")
    bashLogoEl.setAttribute("opacity", EXPORT_BASH_LOGO_OPACITY)
    // Paint watermark behind wheel rings, ticks, and orbiting team badges
    bgRect.after(bashLogoEl)
  }

  const asOfEl = document.createElementNS(svgNs, "text")
  asOfEl.setAttribute("data-export-as-of", "true")
  asOfEl.setAttribute("x", String(EXPORT_META_LEFT_X))
  asOfEl.setAttribute("y", String(EXPORT_AS_OF_Y))
  asOfEl.setAttribute("text-anchor", "start")
  asOfEl.setAttribute("fill", "#334155")
  asOfEl.setAttribute("font-size", "12")
  asOfEl.setAttribute("font-weight", "600")
  asOfEl.textContent = asOfLabel
  clone.appendChild(asOfEl)

  const dateEl = document.createElementNS(svgNs, "text")
  dateEl.setAttribute("data-export-date", "true")
  dateEl.setAttribute("x", String(EXPORT_META_LEFT_X))
  dateEl.setAttribute("y", String(EXPORT_DATE_BASELINE_Y))
  dateEl.setAttribute("text-anchor", "start")
  dateEl.setAttribute("fill", "#64748b")
  dateEl.setAttribute("font-size", "11")
  dateEl.setAttribute("font-weight", "500")
  dateEl.setAttribute("class", "tabular-nums")
  dateEl.textContent = formatSvgExportDate(new Date())
  clone.appendChild(dateEl)

  const serialized = new XMLSerializer().serializeToString(clone)
  return `<?xml version="1.0" encoding="UTF-8"?>\n${serialized}`
}

async function renderWheelSvgToPngBlob(svgText: string): Promise<Blob> {
  const svgBlob = new Blob([svgText], { type: "image/svg+xml;charset=utf-8" })
  const svgUrl = URL.createObjectURL(svgBlob)
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image()
      image.decoding = "sync"
      image.onload = () => resolve(image)
      image.onerror = () => reject(new Error("Failed to decode Championship Wheel SVG"))
      image.src = svgUrl
    })
    if (typeof img.decode === "function") {
      try {
        await img.decode()
      } catch {
        // onload already fired; proceed to drawImage if decode rejects in older engines
      }
    }

    const canvas = document.createElement("canvas")
    canvas.width = PNG_EXPORT_SIZE
    canvas.height = PNG_EXPORT_SIZE
    const ctx = canvas.getContext("2d")
    if (!ctx) throw new Error("Canvas 2D context unavailable")

    ctx.fillStyle = "#ffffff"
    ctx.fillRect(0, 0, PNG_EXPORT_SIZE, PNG_EXPORT_SIZE)
    ctx.drawImage(img, 0, 0, PNG_EXPORT_SIZE, PNG_EXPORT_SIZE)

    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob)
          else reject(new Error("Failed to encode Championship Wheel PNG"))
        },
        "image/png"
      )
    })
  } finally {
    URL.revokeObjectURL(svgUrl)
  }
}

function estimatePillWidth(label: string): number {
  return Math.max(58, Math.round(label.length * 6.4 + 18))
}

function formatRoundPct(pct: number): string {
  if (pct >= 99.95) return "100%"
  if (pct <= 0) return "0%"
  if (pct < 0.1) return "<0.1%"
  return `${pct.toFixed(1)}%`
}

function monteCarloMargin(pct: number, iterations: number): string {
  const p = Math.min(1, Math.max(0, pct / 100))
  const n = Math.max(1, iterations)
  const moe = 1.96 * Math.sqrt((p * (1 - p)) / n) * 100
  return moe < 0.05 ? "<0.1" : moe.toFixed(1)
}

function getTeamInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "?"
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
}

function formatSliceCallout(
  teamName: string,
  roundKey: PlayoffRoundKey,
  pct: number,
  seasonType: "fall" | "summer",
  isCompletedChampion: boolean
): { prefix: string; value: string } {
  const value = formatRoundPct(pct)
  const cupName = seasonType === "summer" ? "Summer Cup" : "BASH Cup"
  if (isCompletedChampion && roundKey === "winCup") {
    return { prefix: `${teamName} won the ${cupName}:`, value: "100%" }
  }
  switch (roundKey) {
    case "makePlayoffs":
      return { prefix: `Odds ${teamName} make playoffs:`, value }
    case "makeSemis":
      return { prefix: `Odds ${teamName} make semis:`, value }
    case "makeFinals":
      return { prefix: `Odds ${teamName} make finals:`, value }
    case "winCup":
      return { prefix: `Odds ${teamName} win ${cupName}:`, value }
  }
}

export function PlayoffOddsWheel({
  snapshot,
  highlightedSlug,
  onHighlight,
  onSelectTeam,
  baselineTeamOrder,
  isWhatIfActive,
}: {
  snapshot: PlayoffOddsSnapshot
  highlightedSlug: string | null
  onHighlight: (slug: string | null) => void
  onSelectTeam: (slug: string) => void
  baselineTeamOrder?: string[]
  isWhatIfActive: boolean
}) {
  const svgRef = useRef<SVGSVGElement | null>(null)
  const lastPointerType = useRef<string | null>(null)
  const shareResetTimerRef = useRef<number | null>(null)
  const [isExportingPng, setIsExportingPng] = useState(false)
  const [shareCopied, setShareCopied] = useState(false)
  const [exportError, setExportError] = useState<string | null>(null)
  const [activeSliceKey, setActiveSliceKey] = useState<{
    roundKey: PlayoffRoundKey
    slug: string
  } | null>(null)

  const rounds = useMemo(() => snapshot.playoffRounds ?? [], [snapshot.playoffRounds])
  const orderedTeams = useMemo(
    () => computeWheelTeamOrder(snapshot.teams, baselineTeamOrder),
    [snapshot.teams, baselineTeamOrder]
  )
  const rankedByCup = useMemo(
    () => computeWheelTeamOrder(snapshot.teams),
    [snapshot.teams]
  )

  const ringRadii = useMemo(
    () => computeRingRadii(rounds.length, R_INNER, R_OUTER, RING_GAP),
    [rounds.length]
  )

  const ringLayouts = useMemo(() => {
    return rounds.map((round, ringIdx) => {
      const band = ringRadii[ringIdx]
      const pillWidth = estimatePillWidth(round.label)
      const pillHalfWidth = pillWidth / 2
      const total = orderedTeams.reduce((sum, t) => sum + Math.max(0, t.roundPcts?.[round.key] ?? 0), 0)
      if (!band || total <= 0) {
        return {
          round,
          band,
          pillWidth,
          slices: [] as Array<{
            team: TeamOddsRow
            pct: number
            startDeg: number
            endDeg: number
            midDeg: number
            path: string
            fill: string
            baseHex: string
            textColor: "#111827" | "#ffffff"
            stroke: string | null
            anchor: { x: number; y: number }
            labelPos: { x: number; y: number; text: string } | null
          }>,
        }
      }

      let cursorDeg = 0
      const slices = []
      for (const team of orderedTeams) {
        const pct = Math.max(0, team.roundPcts?.[round.key] ?? 0)
        if (pct <= 0) continue
        const sweep = (pct / total) * 360
        const startDeg = cursorDeg
        const endDeg = cursorDeg + sweep
        cursorDeg = endDeg
        const midDeg = (startDeg + endDeg) / 2
        const baseHex = resolveTeamColor(team.slug, snapshot.teamColors)
        const colors = getRingSliceColors(baseHex, ringIdx, rounds.length)
        const path = annularSectorPath(CX, CY, band.innerR, band.outerR, startDeg, endDeg)
        const placement = computeLabelPlacement(startDeg, endDeg, band.midR, pillHalfWidth)
        const labelPos = placement
          ? {
              ...polarToCartesian(CX, CY, band.midR, placement.angleDeg),
              text: formatWheelSlicePct(pct, placement.spanDeg),
            }
          : null
        const anchor = labelPos
          ? { x: labelPos.x, y: labelPos.y }
          : polarToCartesian(CX, CY, band.midR, midDeg)

        slices.push({
          team,
          pct,
          startDeg,
          endDeg,
          midDeg,
          path,
          baseHex,
          ...colors,
          anchor,
          labelPos,
        })
      }

      return { round, band, pillWidth, slices }
    })
  }, [rounds, ringRadii, orderedTeams, snapshot.teamColors])

  const hasWheelData = useMemo(
    () => ringLayouts.some((rl) => rl.slices.length > 0),
    [ringLayouts]
  )

  const outerLogos = useMemo(() => {
    const outerRing = ringLayouts[0]
    if (!outerRing || outerRing.slices.length === 0) return []
    const targets = outerRing.slices.map((s) => ({
      slug: s.team.slug,
      targetDeg: s.midDeg,
    }))
    const resolved = resolveLogoAngles(targets, 20)
    const teamBySlug = new Map(orderedTeams.map((t) => [t.slug, t]))
    return resolved.map((entry) => {
      const team = teamBySlug.get(entry.slug)!
      const rawUrl = getTeamLogoUrl(team.slug, snapshot.seasonId)
      const logoUrl = rawUrl ? getOptimizedLogoUrl(rawUrl, 48) : null
      const edgePt = polarToCartesian(CX, CY, R_OUTER + 2, entry.targetDeg)
      const elbowPt = polarToCartesian(CX, CY, R_OUTER + 16, entry.targetDeg)
      const logoCenter = polarToCartesian(CX, CY, R_LOGO, entry.placedDeg)
      const tickEnd = polarToCartesian(CX, CY, R_LOGO - LOGO_RADIUS - 2, entry.placedDeg)
      return {
        team,
        rawUrl,
        logoUrl,
        badgeColor: getTeamLogoColor(team.slug),
        edgePt,
        elbowPt,
        tickEnd,
        logoCenter,
        color: resolveTeamColor(team.slug, snapshot.teamColors),
      }
    })
  }, [ringLayouts, orderedTeams, snapshot.seasonId, snapshot.teamColors])

  const activeSlice = useMemo(() => {
    if (!activeSliceKey || highlightedSlug !== activeSliceKey.slug) return null
    const ring = ringLayouts.find((rl) => rl.round.key === activeSliceKey.roundKey)
    const slice = ring?.slices.find((s) => s.team.slug === activeSliceKey.slug)
    if (!ring || !slice) return null
    return { round: ring.round, slice }
  }, [activeSliceKey, highlightedSlug, ringLayouts])

  // Clear stale slice callout state when highlight changes externally (e.g. PlayoffOddsTable hover)
  // so hovering back onto the previous team from the table never resurrects an old slice tooltip.
  useEffect(() => {
    if (activeSliceKey && highlightedSlug !== activeSliceKey.slug) {
      setActiveSliceKey(null)
    }
  }, [activeSliceKey, highlightedSlug])

  // Global document keydown: WCAG 1.4.13 Escape dismissal even when mouse-hovering with focus
  // outside the wheel section, plus Tab cleanup so a canceled touch never blocks keyboard focus.
  const hasActiveWheelState = highlightedSlug !== null || activeSliceKey !== null
  useEffect(() => {
    const onDocumentKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Tab") {
        lastPointerType.current = null
      } else if (e.key === "Escape" && hasActiveWheelState) {
        setActiveSliceKey(null)
        onHighlight(null)
      }
    }
    document.addEventListener("keydown", onDocumentKeyDown)
    return () => document.removeEventListener("keydown", onDocumentKeyDown)
  }, [hasActiveWheelState, onHighlight])

  useEffect(() => {
    return () => {
      if (shareResetTimerRef.current !== null) {
        window.clearTimeout(shareResetTimerRef.current)
      }
    }
  }, [])

  if (!hasWheelData) {
    return (
      <section aria-label="Championship probability wheel">
        <div className="flex h-[180px] items-center justify-center rounded-lg border border-border/60 bg-muted/20 px-4 text-center text-xs text-muted-foreground">
          Championship wheel is unavailable for this season snapshot.
        </div>
      </section>
    )
  }

  const focusedTeam =
    highlightedSlug ? snapshot.teams.find((t) => t.slug === highlightedSlug) ?? null : null
  const championTeam =
    snapshot.championSlug ? snapshot.teams.find((t) => t.slug === snapshot.championSlug) ?? null : null
  const isCompletedResult =
    !isWhatIfActive &&
    Boolean(snapshot.championSlug) &&
    snapshot.gamesRemaining === 0

  const handleTeamPointerEnter = (slug: string, pointerType: string) => {
    if (pointerType === "mouse") {
      setActiveSliceKey(null)
      onHighlight(slug)
    }
  }

  const handleSlicePointerEnter = (roundKey: PlayoffRoundKey, slug: string, pointerType: string) => {
    if (pointerType === "mouse") {
      onHighlight(slug)
      setActiveSliceKey({ roundKey, slug })
    }
  }

  const handleTeamPointerLeave = (pointerType: string) => {
    if (pointerType === "mouse") {
      setActiveSliceKey(null)
      onHighlight(null)
    }
  }

  const handleTeamActivate = (slug: string) => {
    setActiveSliceKey(null)
    if (lastPointerType.current === "touch") {
      onHighlight(highlightedSlug === slug ? null : slug)
    } else {
      onSelectTeam(slug)
    }
    lastPointerType.current = null
  }

  const handleSliceActivate = (roundKey: PlayoffRoundKey, slug: string) => {
    if (lastPointerType.current === "touch") {
      const isSameSlice =
        activeSliceKey?.roundKey === roundKey &&
        activeSliceKey?.slug === slug &&
        highlightedSlug === slug
      if (isSameSlice) {
        setActiveSliceKey(null)
        onHighlight(null)
      } else {
        setActiveSliceKey({ roundKey, slug })
        onHighlight(slug)
      }
    } else {
      onSelectTeam(slug)
    }
    lastPointerType.current = null
  }

  const buildTeamAriaLabel = (team: TeamOddsRow) => {
    const parts = rounds.map((r) => `${r.label} ${formatRoundPct(team.roundPcts?.[r.key] ?? 0)}`)
    return `${team.name}: ${parts.join(", ")}`
  }

  const centerTeam = focusedTeam ?? championTeam
  const centerRawLogo = centerTeam ? getTeamLogoUrl(centerTeam.slug, snapshot.seasonId) : null
  const centerLogoUrl =
    centerTeam && centerRawLogo ? getOptimizedLogoUrl(centerRawLogo, 48) : null
  const centerBadgeColor = centerTeam ? getTeamLogoColor(centerTeam.slug) : null

  const generateWheelPng = async (): Promise<{ pngBlob: Blob; filename: string } | null> => {
    const svgEl = svgRef.current
    if (!svgEl) return null
    const asOfLabel = computeExportAsOfLabel(snapshot, isWhatIfActive)
    const svgText = await serializeStandaloneWheelSvg(svgEl, asOfLabel)
    const pngBlob = await renderWheelSvgToPngBlob(svgText)
    const safeSeason =
      snapshot.seasonId.replace(/[^a-z0-9_-]+/gi, "-").replace(/^-|-$/g, "") || "season"
    return { pngBlob, filename: `bash-championship-wheel-${safeSeason}.png` }
  }

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const markShareCopied = () => {
    setShareCopied(true)
    if (shareResetTimerRef.current !== null) {
      window.clearTimeout(shareResetTimerRef.current)
    }
    shareResetTimerRef.current = window.setTimeout(() => {
      setShareCopied(false)
      shareResetTimerRef.current = null
    }, 2000)
  }

  const handleShareWheel = async () => {
    if (!svgRef.current || isExportingPng) return
    setIsExportingPng(true)
    setExportError(null)
    try {
      const result = await generateWheelPng()
      if (!result) return
      const { pngBlob, filename } = result
      const title = `${snapshot.seasonName} Championship Odds`

      // 1. Native Web Share Sheet with PNG file (iOS Safari, Android Chrome, macOS Safari on HTTPS)
      if (typeof navigator.share === "function" && typeof File !== "undefined") {
        const pngFile = new File([pngBlob], filename, { type: "image/png" })
        const shareData: ShareData = { files: [pngFile], title }
        const canShareFiles =
          typeof navigator.canShare === "function" ? navigator.canShare(shareData) : false
        if (canShareFiles) {
          try {
            await navigator.share(shareData)
            return
          } catch (err) {
            if (err instanceof DOMException && err.name === "AbortError") return
          }
        }
      }

      // 2. Copy PNG image directly to clipboard (desktop browsers on HTTPS)
      if (
        navigator.clipboard &&
        typeof navigator.clipboard.write === "function" &&
        typeof ClipboardItem !== "undefined"
      ) {
        try {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": pngBlob })])
          markShareCopied()
          return
        } catch {
          // Fall through to direct PNG download
        }
      }

      // 3. Universal fallback (e.g. non-HTTPS local LAN preview): download the PNG
      triggerBlobDownload(pngBlob, filename)
    } catch (err) {
      setExportError(errorMessage(err, "Could not share PNG. Please try again."))
    } finally {
      setIsExportingPng(false)
    }
  }

  const handleDownloadPng = async () => {
    if (!svgRef.current || isExportingPng) return
    setIsExportingPng(true)
    setExportError(null)
    try {
      const result = await generateWheelPng()
      if (!result) return
      triggerBlobDownload(result.pngBlob, result.filename)
    } catch (err) {
      setExportError(errorMessage(err, "Could not export PNG. Please try again."))
    } finally {
      setIsExportingPng(false)
    }
  }

  return (
    <section
      aria-label="Championship probability wheel"
      className="space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground/80">
        <div className="space-y-0.5">
          <p>
            <span className="sm:hidden">Tap any slice or logo for round-by-round odds.</span>
            <span className="hidden sm:inline">
              Hover any slice or logo to trace a team across every round; click to open its full breakdown.
            </span>
            {isWhatIfActive && " Reflects active What-If scenario."}
          </p>
          {snapshot.format.allTeamsQualify && (
            <p className="text-[11px] text-muted-foreground">
              Summer Rule 219: everyone makes playoffs (100% outer ring) — inner rings show the bracket race.
            </p>
          )}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={handleShareWheel}
            disabled={isExportingPng}
            title={shareCopied ? "Image copied!" : "Share Championship Wheel PNG"}
            aria-label="Share Championship Wheel"
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-border/50 bg-card px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground/80 transition-colors hover:bg-muted/60 hover:text-foreground disabled:cursor-wait disabled:opacity-50"
          >
            {shareCopied ? (
              <Check className="h-2.5 w-2.5 text-emerald-600" aria-hidden="true" />
            ) : (
              <Share2 className="h-2.5 w-2.5" aria-hidden="true" />
            )}
            <span>{shareCopied ? "Copied" : "Share"}</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadPng}
            disabled={isExportingPng}
            title="Download Championship Wheel as PNG"
            aria-label="Download Championship Wheel PNG"
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-border/50 bg-card px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground/80 transition-colors hover:bg-muted/60 hover:text-foreground disabled:cursor-wait disabled:opacity-50"
          >
            <Download className="h-2.5 w-2.5" aria-hidden="true" />
            <span>PNG</span>
          </button>
        </div>
      </div>

      {exportError && (
        <p role="alert" className="text-[11px] font-medium text-destructive">
          {exportError}
        </p>
      )}

      <div className="rounded-lg border border-border/60 bg-card p-3 sm:p-4">
        <div
          className="grid items-center gap-4 lg:grid-cols-[minmax(0,1fr)_280px] lg:items-start"
          onPointerLeave={(e) => handleTeamPointerLeave(e.pointerType)}
        >
          {/* Concentric SVG Wheel + Floating Slice Odds Callout */}
          <div className="flex items-center justify-center">
            <div className="relative w-full max-w-[540px]">
              <svg
                ref={svgRef}
                viewBox={`0 0 ${VIEWBOX_SIZE} ${VIEWBOX_SIZE}`}
                role="group"
                aria-label={`${snapshot.seasonName} championship probability wheel`}
                className="block h-auto w-full select-none overflow-visible"
                onPointerCancel={() => {
                  lastPointerType.current = null
                }}
                onPointerLeave={(e) => {
                  if (e.pointerType === "mouse") setActiveSliceKey(null)
                }}
              >
              {/* Perimeter leader ticks */}
              <g aria-hidden="true">
                {outerLogos.map(({ team, edgePt, elbowPt, tickEnd, color }) => {
                  const active = highlightedSlug === team.slug
                  const dimmed = highlightedSlug !== null && !active
                  return (
                    <polyline
                      key={`tick-${team.slug}`}
                      points={`${edgePt.x},${edgePt.y} ${elbowPt.x},${elbowPt.y} ${tickEnd.x},${tickEnd.y}`}
                      fill="none"
                      stroke={active ? color : "var(--border)"}
                      strokeWidth={active ? 2 : 1.25}
                      opacity={dimmed ? 0.28 : 1}
                      className="transition-opacity duration-150 motion-reduce:transition-none"
                    />
                  )
                })}
              </g>

              {/* Concentric rings (outermost -> innermost) */}
              {ringLayouts.map(({ round, slices }) => (
                <g key={round.key} data-wheel-ring={round.key}>
                  {slices.map((slice) => {
                    const active = highlightedSlug === slice.team.slug
                    const dimmed = highlightedSlug !== null && !active
                    return (
                      <g
                        key={`${round.key}-${slice.team.slug}`}
                        role="button"
                        tabIndex={0}
                        aria-label={`${slice.team.name} — ${round.label}: ${formatRoundPct(slice.pct)}`}
                        data-wheel-slice={`${round.key}:${slice.team.slug}`}
                        className="cursor-pointer focus:outline-none [&:focus-visible>path]:stroke-foreground [&:focus-visible>path]:stroke-2"
                        onPointerDown={(e) => {
                          lastPointerType.current = e.pointerType
                        }}
                        onPointerEnter={(e) =>
                          handleSlicePointerEnter(round.key, slice.team.slug, e.pointerType)
                        }
                        onFocus={() => {
                          if (lastPointerType.current !== "touch") {
                            onHighlight(slice.team.slug)
                            setActiveSliceKey({ roundKey: round.key, slug: slice.team.slug })
                          }
                        }}
                        onClick={() => handleSliceActivate(round.key, slice.team.slug)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault()
                            onSelectTeam(slice.team.slug)
                          }
                        }}
                      >
                        <path
                          d={slice.path}
                          fill={slice.fill}
                          fillRule="evenodd"
                          stroke={slice.stroke ?? "var(--card)"}
                          strokeWidth={slice.stroke ? 1 : 0.75}
                          opacity={dimmed ? 0.28 : 1}
                          className="transition-opacity duration-150 motion-reduce:transition-none"
                        />
                        {slice.labelPos && (
                          <text
                            x={slice.labelPos.x}
                            y={slice.labelPos.y}
                            textAnchor="middle"
                            dominantBaseline="central"
                            fill={slice.textColor}
                            fontSize={round.key === "makePlayoffs" ? 13 : 11.5}
                            fontWeight={600}
                            opacity={dimmed ? 0.3 : 1}
                            pointerEvents="none"
                            className="tabular-nums transition-opacity duration-150 motion-reduce:transition-none"
                          >
                            {slice.labelPos.text}
                          </text>
                        )}
                      </g>
                    )
                  })}
                </g>
              ))}

              {/* 12 o'clock ring title pills */}
              <g pointerEvents="none" aria-hidden="true">
                {ringLayouts.map(({ round, band, pillWidth }) => {
                  if (!band) return null
                  const y = CY - band.midR
                  return (
                    <g key={`label-${round.key}`}>
                      <rect
                        x={CX - pillWidth / 2}
                        y={y - 10}
                        width={pillWidth}
                        height={20}
                        rx={10}
                        fill="rgba(15, 23, 42, 0.80)"
                      />
                      <text
                        x={CX}
                        y={y + 0.5}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill="#ffffff"
                        fontSize={10.5}
                        fontWeight={600}
                      >
                        {round.label}
                      </text>
                    </g>
                  )
                })}
              </g>

              {/* Center hole: Trophy by default, Champion if decided, or hovered team's Cup % */}
              <g pointerEvents="none">
                <circle
                  cx={CX}
                  cy={CY}
                  r={R_INNER - 2}
                  fill="var(--card)"
                  stroke="var(--border)"
                  strokeWidth={1.25}
                />
                {centerTeam ? (
                  <>
                    {centerLogoUrl ? (
                      <>
                        <circle
                          cx={CX}
                          cy={CY - 14}
                          r={16}
                          fill={centerBadgeColor ?? "var(--card)"}
                          stroke="rgba(15, 23, 42, 0.14)"
                          strokeWidth={0.75}
                        />
                        {centerRawLogo === "/team-logos/yetis_1024.png" && (
                          <circle cx={CX} cy={CY - 14} r={8.5} fill="#ffffff" />
                        )}
                        <image
                          href={centerLogoUrl}
                          data-export-src={centerRawLogo ?? undefined}
                          x={CX - 13}
                          y={CY - 27}
                          width={26}
                          height={26}
                          preserveAspectRatio="xMidYMid meet"
                          className="team-logo-artwork"
                        />
                      </>
                    ) : (
                      <text
                        x={CX}
                        y={CY - 12}
                        textAnchor="middle"
                        dominantBaseline="central"
                        fill="var(--foreground)"
                        fontSize={12}
                        fontWeight={700}
                      >
                        {getTeamInitials(centerTeam.name)}
                      </text>
                    )}
                    <text
                      x={CX}
                      y={CY + 14}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="var(--foreground)"
                      fontSize={13}
                      fontWeight={700}
                      className="tabular-nums"
                    >
                      {snapshot.championSlug === centerTeam.slug && !focusedTeam
                        ? "Won"
                        : formatRoundPct(centerTeam.winCupPct ?? 0)}
                    </text>
                    <text
                      x={CX}
                      y={CY + 28}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="var(--muted-foreground)"
                      fontSize={9}
                      fontWeight={500}
                    >
                      {snapshot.championSlug === centerTeam.slug ? "Champion" : "Win Cup"}
                    </text>
                  </>
                ) : (
                  <>
                    {/* Minimalist Trophy glyph centered in hole */}
                    <g
                      transform={`translate(${CX - 14}, ${CY - 24}) scale(1.18)`}
                      fill="none"
                      stroke="var(--muted-foreground)"
                      strokeWidth={1.8}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
                      <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
                      <path d="M4 22h16" />
                      <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
                      <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
                      <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
                    </g>
                    <text
                      x={CX}
                      y={CY + 17}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fill="var(--muted-foreground)"
                      fontSize={9.5}
                      fontWeight={600}
                    >
                      {snapshot.seasonType === "summer" ? "Summer Cup" : "BASH Cup"}
                    </text>
                  </>
                )}
              </g>

              {/* Orbiting perimeter team logo badges */}
              <g>
                {outerLogos.map(({ team, rawUrl, logoUrl, badgeColor, logoCenter }) => {
                  const active = highlightedSlug === team.slug
                  const dimmed = highlightedSlug !== null && !active
                  const showImg = Boolean(logoUrl)
                  return (
                    <g
                      key={`logo-${team.slug}`}
                      role="button"
                      tabIndex={0}
                      aria-label={buildTeamAriaLabel(team)}
                      className="cursor-pointer focus:outline-none [&:focus-visible>circle:first-of-type]:stroke-foreground [&:focus-visible>circle:first-of-type]:stroke-[2.5]"
                      opacity={dimmed ? 0.35 : 1}
                      onPointerDown={(e) => {
                        lastPointerType.current = e.pointerType
                      }}
                      onPointerEnter={(e) => handleTeamPointerEnter(team.slug, e.pointerType)}
                      onFocus={() => {
                        if (lastPointerType.current !== "touch") {
                          setActiveSliceKey(null)
                          onHighlight(team.slug)
                        }
                      }}
                      onClick={() => handleTeamActivate(team.slug)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault()
                          onSelectTeam(team.slug)
                        }
                      }}
                    >
                      <circle
                        cx={logoCenter.x}
                        cy={logoCenter.y}
                        r={LOGO_RADIUS}
                        fill={showImg ? badgeColor : "var(--card)"}
                        stroke="rgba(15, 23, 42, 0.16)"
                        strokeWidth={1.25}
                      />
                      {showImg ? (
                        <>
                          {rawUrl === "/team-logos/yetis_1024.png" && (
                            <circle cx={logoCenter.x} cy={logoCenter.y} r={10.5} fill="#ffffff" />
                          )}
                          <image
                            href={logoUrl!}
                            data-export-src={rawUrl ?? undefined}
                            x={logoCenter.x - 18}
                            y={logoCenter.y - 18}
                            width={36}
                            height={36}
                            preserveAspectRatio="xMidYMid meet"
                            className="team-logo-artwork"
                          />
                        </>
                      ) : (
                        <text
                          x={logoCenter.x}
                          y={logoCenter.y + 0.5}
                          textAnchor="middle"
                          dominantBaseline="central"
                          fill="var(--foreground)"
                          fontSize={12}
                          fontWeight={700}
                        >
                          {getTeamInitials(team.name)}
                        </text>
                      )}
                    </g>
                  )
                })}
              </g>
              </svg>

              {/* Floating Slice Hover/Focus Callout (MoneyPuck-style, flips below near 12 o'clock) */}
              {activeSlice && (() => {
                const { round, slice } = activeSlice
                const anchorXPct = (slice.anchor.x / VIEWBOX_SIZE) * 100
                const anchorYPct = (slice.anchor.y / VIEWBOX_SIZE) * 100
                const flipBelow = slice.anchor.y < 145
                const alignPct = anchorXPct < 28 ? 22 : anchorXPct > 72 ? 78 : 50
                const borderHex =
                  slice.baseHex.toLowerCase() === "#f9fafb" ? "#64748b" : slice.fill
                const isCompChamp =
                  isCompletedResult && snapshot.championSlug === slice.team.slug
                const callout = formatSliceCallout(
                  slice.team.name,
                  round.key,
                  slice.pct,
                  snapshot.seasonType,
                  isCompChamp
                )

                return (
                  <div
                    aria-hidden="true"
                    data-wheel-slice-tooltip={`${round.key}:${slice.team.slug}`}
                    className="pointer-events-none absolute z-20 w-max max-w-[230px] rounded-md border-2 bg-card/95 px-2.5 py-1.5 text-center text-xs leading-snug text-foreground shadow-md backdrop-blur-[2px]"
                    style={{
                      left: `${anchorXPct}%`,
                      top: `${anchorYPct}%`,
                      borderColor: borderHex,
                      transform: flipBelow
                        ? `translate(${-alignPct}%, 12px)`
                        : `translate(${-alignPct}%, calc(-100% - 12px))`,
                    }}
                  >
                    <span className="font-medium text-foreground">{callout.prefix}</span>{" "}
                    <span className="font-bold tabular-nums text-foreground">{callout.value}</span>
                    <span
                      className={cn(
                        "absolute h-2.5 w-2.5 -translate-x-1/2 rotate-45 bg-card",
                        flipBelow
                          ? "-top-[6px] border-l-2 border-t-2"
                          : "-bottom-[6px] border-b-2 border-r-2"
                      )}
                      style={{
                        left: `${alignPct}%`,
                        borderColor: borderHex,
                      }}
                    />
                  </div>
                )
              })()}
            </div>
          </div>

          {/* Desktop Right-Hand Panel: Focused Round Breakdown + Always-Mounted Ranked List */}
          <div className="hidden lg:flex lg:flex-col lg:gap-3 lg:border-l lg:border-border/50 lg:pl-4">
            {focusedTeam ? (
              <div className="space-y-2.5 rounded-md border border-border/60 bg-muted/25 p-2.5">
                <div className="flex items-center gap-2">
                  <TeamLogo slug={focusedTeam.slug} name={focusedTeam.name} size={24} seasonId={snapshot.seasonId} />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-semibold text-foreground">{focusedTeam.name}</div>
                    <div className="text-[11px] tabular-nums text-muted-foreground">
                      {focusedTeam.w}-{focusedTeam.otw + focusedTeam.sow}-{focusedTeam.otl}-{focusedTeam.l} ·{" "}
                      {focusedTeam.pts} pts
                    </div>
                  </div>
                </div>

                <dl className="space-y-2">
                  {rounds.map((round, rIdx) => {
                    const pct = focusedTeam.roundPcts?.[round.key] ?? 0
                    const baseHex = resolveTeamColor(focusedTeam.slug, snapshot.teamColors)
                    const { fill } = getRingSliceColors(baseHex, rIdx, rounds.length)
                    return (
                      <div key={round.key} className="space-y-1">
                        <div className="flex items-baseline justify-between gap-2 text-[11px]">
                          <dt className="text-muted-foreground">{round.label}</dt>
                          <dd className="font-semibold tabular-nums text-foreground">
                            {formatRoundPct(pct)}
                            {!isCompletedResult && pct > 0 && pct < 100 && (
                              <span className="ml-1 text-[10px] font-normal text-muted-foreground">
                                ±{monteCarloMargin(pct, snapshot.iterations)}
                              </span>
                            )}
                          </dd>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full"
                            style={{ width: `${Math.min(100, Math.max(0, pct))}%`, backgroundColor: fill }}
                          />
                        </div>
                      </div>
                    )
                  })}
                </dl>

                <button
                  type="button"
                  onClick={() => onSelectTeam(focusedTeam.slug)}
                  className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-primary hover:underline underline-offset-4"
                >
                  View team breakdown
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <p className="rounded-md border border-dashed border-border/60 bg-muted/15 px-2.5 py-2 text-[11px] leading-snug text-muted-foreground">
                Hover or focus a slice or team below to inspect round-by-round odds.
              </p>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                <span>Championship odds</span>
                <span>Win Cup</span>
              </div>
              <ul data-wheel-desktop-list className="divide-y divide-border/40">
                {rankedByCup.map((team) => {
                  const isChamp = snapshot.championSlug === team.slug
                  const cupPct = team.winCupPct ?? 0
                  const active = highlightedSlug === team.slug
                  return (
                    <li key={team.slug}>
                      <button
                        type="button"
                        onPointerEnter={(e) => handleTeamPointerEnter(team.slug, e.pointerType)}
                        onFocus={() => {
                          setActiveSliceKey(null)
                          onHighlight(team.slug)
                        }}
                        onClick={() => onSelectTeam(team.slug)}
                        className={cn(
                          "flex w-full cursor-pointer items-center justify-between gap-2 rounded px-1.5 py-1.5 text-left text-xs transition-colors hover:bg-muted/60",
                          active && "bg-muted/70"
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <TeamLogo slug={team.slug} name={team.name} size={20} seasonId={snapshot.seasonId} />
                          <span className="truncate font-medium text-foreground">{team.name}</span>
                        </span>
                        {isChamp ? (
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                            Won
                          </span>
                        ) : (
                          <span
                            className={cn(
                              "shrink-0 tabular-nums font-semibold",
                              cupPct > 0 ? "text-foreground" : "text-muted-foreground/45"
                            )}
                          >
                            {cupPct > 0 ? formatRoundPct(cupPct) : "—"}
                          </span>
                        )}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </div>
          </div>
        </div>

        {/* Mobile / Tablet Focus Strip + Team Logo Selector */}
        <div className="mt-3 space-y-2.5 border-t border-border/50 pt-3 lg:hidden">
          {focusedTeam ? (
            <div className="space-y-2 rounded-md border border-border/60 bg-muted/25 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <TeamLogo slug={focusedTeam.slug} name={focusedTeam.name} size={22} seasonId={snapshot.seasonId} />
                  <span className="truncate text-xs font-semibold text-foreground">{focusedTeam.name}</span>
                </div>
                <button
                  type="button"
                  aria-label={`Clear ${focusedTeam.name} selection`}
                  onClick={() => {
                    setActiveSliceKey(null)
                    onHighlight(null)
                  }}
                  className="inline-flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
              <ol
                aria-label={`${focusedTeam.name} playoff path`}
                className="flex items-stretch gap-0.5 sm:gap-1.5"
              >
                {rounds.map((round, rIdx) => {
                  const pct = focusedTeam.roundPcts?.[round.key] ?? 0
                  const baseHex = resolveTeamColor(focusedTeam.slug, snapshot.teamColors)
                  const { fill } = getRingSliceColors(baseHex, rIdx, rounds.length)
                  const barColor = baseHex.toLowerCase() === "#f9fafb" ? "#94a3b8" : fill
                  const stageLabel = round.key === "winCup" ? "Cup" : round.shortLabel
                  return (
                    <li
                      key={round.key}
                      className="flex min-w-0 flex-1 items-center gap-0.5 sm:gap-1.5"
                    >
                      <div className="flex min-w-0 flex-1 flex-col items-center gap-1 rounded border border-border/50 bg-card px-1 py-1.5 text-center sm:px-2">
                        <span className="max-w-full truncate text-[10px] font-medium leading-none text-muted-foreground">
                          {stageLabel}
                        </span>
                        <span className="text-[11px] font-semibold leading-none tabular-nums text-foreground sm:text-xs">
                          {formatRoundPct(pct)}
                        </span>
                        <div className="mt-0.5 h-1 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.min(100, Math.max(0, pct))}%`,
                              backgroundColor: barColor,
                            }}
                          />
                        </div>
                      </div>
                      {rIdx < rounds.length - 1 && (
                        <ChevronRight
                          className="h-3 w-3 shrink-0 text-muted-foreground/50 sm:h-3.5 sm:w-3.5"
                          aria-hidden="true"
                        />
                      )}
                    </li>
                  )
                })}
              </ol>
            </div>
          ) : null}

          <ul
            className="flex flex-nowrap items-center justify-between gap-1 overflow-x-auto sm:justify-center sm:gap-3"
            aria-label="Championship wheel team selector"
          >
            {rankedByCup.map((team) => {
              const active = highlightedSlug === team.slug
              const dimmed = highlightedSlug !== null && !active
              const teamColor = resolveTeamColor(team.slug, snapshot.teamColors)
              return (
                <li key={team.slug} className="shrink-0">
                  <button
                    type="button"
                    title={team.name}
                    aria-pressed={active}
                    aria-label={`Inspect ${team.name} round odds`}
                    onClick={() => {
                      setActiveSliceKey(null)
                      onHighlight(active ? null : team.slug)
                    }}
                    className={cn(
                      "inline-flex cursor-pointer items-center justify-center rounded-full p-1.5 transition-opacity hover:bg-muted/60",
                      active && "bg-muted",
                      dimmed && "opacity-45"
                    )}
                    style={active ? { boxShadow: `inset 0 0 0 2px ${teamColor}` } : undefined}
                  >
                    <TeamLogo slug={team.slug} name={team.name} size={24} seasonId={snapshot.seasonId} />
                  </button>
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </section>
  )
}
