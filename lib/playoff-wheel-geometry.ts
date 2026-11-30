import type { TeamOddsRow } from "@/lib/playoff-odds-types"

// WCAG 1.4.3 luminance crossover is 0.17913; raised slightly to 0.24 so bold saturated reds
// (e.g. No ReGretzkys #F11616, L ≈ 0.184) keep crisp white text across all concentric rings
// while light team fills (yellow/silver/white) continue to receive dark #111827 text.
const WHEEL_TEXT_LUMINANCE_CROSSOVER = 0.24

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.startsWith("#") ? hex.slice(1) : hex
  if (!/^[0-9a-f]{6}$/i.test(clean)) return [71, 85, 105]
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ]
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b]
    .map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, "0"))
    .join("")}`
}

function relativeLuminance(r: number, g: number, b: number): number {
  const lin = (c: number) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function mixRgb(
  a: [number, number, number],
  b: [number, number, number],
  weightB: number
): [number, number, number] {
  const w = Math.max(0, Math.min(1, weightB))
  return [
    a[0] * (1 - w) + b[0] * w,
    a[1] * (1 - w) + b[1] * w,
    a[2] * (1 - w) + b[2] * w,
  ]
}

function roundCoord(v: number): string {
  return Number.isFinite(v) ? String(Math.round(v * 100) / 100) : "0"
}

/**
 * Converts polar coordinates into SVG cartesian coordinates, with 0 deg at 12 o'clock moving clockwise.
 */
export function polarToCartesian(
  cx: number,
  cy: number,
  r: number,
  angleDeg: number
): { x: number; y: number } {
  const rad = ((angleDeg - 90) * Math.PI) / 180
  return {
    x: cx + r * Math.cos(rad),
    y: cy + r * Math.sin(rad),
  }
}

/**
 * Builds an SVG annular sector `<path>` `d` string from `startDeg` to `endDeg` (clockwise from 12 o'clock).
 * Uses a dual 180-degree arc path when `endDeg - startDeg >= 359.99` so a 100% champion ring never collapses.
 */
export function annularSectorPath(
  cx: number,
  cy: number,
  innerR: number,
  outerR: number,
  startDeg: number,
  endDeg: number
): string {
  const sweep = endDeg - startDeg
  if (!Number.isFinite(sweep) || sweep <= 0.001 || outerR <= innerR) return ""

  if (sweep >= 359.99) {
    const oTop = polarToCartesian(cx, cy, outerR, startDeg)
    const oBot = polarToCartesian(cx, cy, outerR, startDeg + 180)
    const iTop = polarToCartesian(cx, cy, innerR, startDeg)
    const iBot = polarToCartesian(cx, cy, innerR, startDeg + 180)
    const oR = roundCoord(outerR)
    const iR = roundCoord(innerR)
    return [
      `M ${roundCoord(oTop.x)} ${roundCoord(oTop.y)}`,
      `A ${oR} ${oR} 0 1 1 ${roundCoord(oBot.x)} ${roundCoord(oBot.y)}`,
      `A ${oR} ${oR} 0 1 1 ${roundCoord(oTop.x)} ${roundCoord(oTop.y)}`,
      `M ${roundCoord(iTop.x)} ${roundCoord(iTop.y)}`,
      `A ${iR} ${iR} 0 1 0 ${roundCoord(iBot.x)} ${roundCoord(iBot.y)}`,
      `A ${iR} ${iR} 0 1 0 ${roundCoord(iTop.x)} ${roundCoord(iTop.y)}`,
      "Z",
    ].join(" ")
  }

  const outerStart = polarToCartesian(cx, cy, outerR, startDeg)
  const outerEnd = polarToCartesian(cx, cy, outerR, endDeg)
  const innerEnd = polarToCartesian(cx, cy, innerR, endDeg)
  const innerStart = polarToCartesian(cx, cy, innerR, startDeg)
  const largeArc = sweep > 180 ? 1 : 0
  const oR = roundCoord(outerR)
  const iR = roundCoord(innerR)

  return [
    `M ${roundCoord(outerStart.x)} ${roundCoord(outerStart.y)}`,
    `A ${oR} ${oR} 0 ${largeArc} 1 ${roundCoord(outerEnd.x)} ${roundCoord(outerEnd.y)}`,
    `L ${roundCoord(innerEnd.x)} ${roundCoord(innerEnd.y)}`,
    `A ${iR} ${iR} 0 ${largeArc} 0 ${roundCoord(innerStart.x)} ${roundCoord(innerStart.y)}`,
    "Z",
  ].join(" ")
}

export interface RingRadiusBand {
  innerR: number
  outerR: number
  midR: number
}

/**
 * Computes evenly spaced concentric ring radii ordered outermost (index 0) -> innermost.
 */
export function computeRingRadii(
  ringCount: number,
  rInner = 52,
  rOuter = 252,
  gap = 2.5
): RingRadiusBand[] {
  if (ringCount <= 0 || rOuter <= rInner) return []
  const totalGap = gap * Math.max(0, ringCount - 1)
  const bandWidth = (rOuter - rInner - totalGap) / ringCount
  const bands: RingRadiusBand[] = []
  for (let i = 0; i < ringCount; i++) {
    const outerR = rOuter - i * (bandWidth + gap)
    const innerR = outerR - bandWidth
    bands.push({
      innerR,
      outerR,
      midR: (innerR + outerR) / 2,
    })
  }
  return bands
}

export interface RingSliceColors {
  fill: string
  textColor: "#111827" | "#ffffff"
  stroke: string | null
}

/**
 * Produces MoneyPuck's darker-outer -> brighter-inner ring progression while choosing
 * WCAG 1.4.3 optimal text contrast (relative luminance crossover 0.17913) and crisp borders
 * for very light team colors (e.g. Yetis silver, Roadrunners white, Loons yellow).
 */
export function getRingSliceColors(
  baseHex: string,
  ringIndex: number,
  ringCount: number
): RingSliceColors {
  const rgb = parseHexRgb(baseHex)
  const baseLum = relativeLuminance(rgb[0], rgb[1], rgb[2])
  const t = ringCount > 1 ? Math.max(0, Math.min(1, ringIndex / (ringCount - 1))) : 1
  const isVeryLight = baseLum > 0.45

  let shaded: [number, number, number]
  if (isVeryLight) {
    // Keep very light teams distinguishable from the white card while stepping brighter toward the Cup
    const minShade = baseLum > 0.8 ? 0.08 : 0.0
    const weight = 0.28 * (1 - t) + minShade * t
    shaded = mixRgb(rgb, [51, 65, 85], weight)
  } else {
    const weight = 0.38 * (1 - t)
    shaded = mixRgb(rgb, [15, 23, 42], weight)
  }

  const shadedLum = relativeLuminance(shaded[0], shaded[1], shaded[2])
  return {
    fill: rgbToHex(shaded[0], shaded[1], shaded[2]),
    textColor: shadedLum > WHEEL_TEXT_LUMINANCE_CROSSOVER ? "#111827" : "#ffffff",
    stroke: isVeryLight ? "rgba(15, 23, 42, 0.16)" : null,
  }
}

/**
 * Computes an unobstructed inline percentage label angle for a slice, dynamically avoiding
 * the 12 o'clock ring title pill based on the ring's radius. Returns null when remaining span < 15 deg.
 */
export function computeLabelPlacement(
  startDeg: number,
  endDeg: number,
  ringMidR: number,
  pillHalfWidth: number
): { angleDeg: number; spanDeg: number } | null {
  const sweep = endDeg - startDeg
  if (!Number.isFinite(sweep) || sweep < 15 || ringMidR <= 0) return null

  const avoidHalfDeg =
    (Math.asin(Math.min(0.95, pillHalfWidth / ringMidR)) * 180) / Math.PI + 4

  // Subtract forbidden 12 o'clock zones around k * 360 deg
  let intervals: Array<[number, number]> = [[startDeg, endDeg]]
  const forbiddenCenters = [0, 360, 720]
  for (const center of forbiddenCenters) {
    const fLo = center - avoidHalfDeg
    const fHi = center + avoidHalfDeg
    const next: Array<[number, number]> = []
    for (const [a, b] of intervals) {
      if (b <= fLo || a >= fHi) {
        next.push([a, b])
      } else {
        if (a < fLo) next.push([a, fLo])
        if (b > fHi) next.push([fHi, b])
      }
    }
    intervals = next
  }

  let best: [number, number] | null = null
  let bestSpan = 0
  for (const iv of intervals) {
    const span = iv[1] - iv[0]
    if (span > bestSpan) {
      bestSpan = span
      best = iv
    }
  }
  if (!best || bestSpan < 15) return null

  const mid = (best[0] + best[1]) / 2
  const normalized = ((mid % 360) + 360) % 360
  return { angleDeg: normalized, spanDeg: bestSpan }
}

/**
 * Gently repels adjacent perimeter logo angles around the circle so neighboring low-odds
 * teams never overlap, while leaving well-spaced logos at their exact target angles.
 */
export function resolveLogoAngles(
  items: ReadonlyArray<{ slug: string; targetDeg: number }>,
  minSeparationDeg = 18
): Array<{ slug: string; targetDeg: number; placedDeg: number }> {
  if (items.length === 0) return []
  const n = items.length
  const effectiveSep = Math.min(minSeparationDeg, Math.max(4, 360 / n - 1))

  const sorted = items
    .map((item, origIdx) => {
      const norm = ((item.targetDeg % 360) + 360) % 360
      return {
        slug: item.slug,
        targetDeg: norm,
        placedDeg: norm,
        origIdx,
      }
    })
    .sort((a, b) => a.targetDeg - b.targetDeg)

  if (n > 1) {
    // Relax in unwrapped monotonic angle space so crossing 0/360 deg never introduces
    // a discontinuous wrap jump between adjacent logos.
    for (let pass = 0; pass < 40; pass++) {
      let moved = false
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n
        const a = sorted[i].placedDeg
        const b = j === 0 ? sorted[0].placedDeg + 360 : sorted[j].placedDeg
        const diff = b - a
        if (diff < effectiveSep - 0.01) {
          const push = (effectiveSep - diff) / 2
          sorted[i].placedDeg = a - push
          sorted[j].placedDeg = j === 0 ? b + push - 360 : b + push
          moved = true
        }
      }
      if (!moved) break
    }
  }

  return sorted
    .sort((a, b) => a.origIdx - b.origIdx)
    .map(({ slug, targetDeg, placedDeg }) => ({
      slug,
      targetDeg,
      placedDeg: ((placedDeg % 360) + 360) % 360,
    }))
}

export function formatWheelSlicePct(pct: number, spanDeg: number): string {
  if (pct >= 99.95) return "100%"
  if (pct > 0 && pct < 0.1) return "<0.1%"
  if (spanDeg >= 24) return `${pct.toFixed(1)}%`
  return `${Math.round(pct)}%`
}

/**
 * Orders teams clockwise starting at 12 o'clock by Win Cup % desc -> Playoff % desc -> Avg Seed asc.
 * When `baselineTeamOrder` is provided (What-If mode), preserves those clock positions so slices
 * morph smoothly in place instead of reshuffling around the wheel.
 */
export function computeWheelTeamOrder(
  teams: ReadonlyArray<TeamOddsRow>,
  baselineTeamOrder?: ReadonlyArray<string>
): TeamOddsRow[] {
  if (baselineTeamOrder && baselineTeamOrder.length > 0) {
    const rankMap = new Map(baselineTeamOrder.map((slug, idx) => [slug, idx]))
    return [...teams].sort((a, b) => {
      const ra = rankMap.get(a.slug) ?? Number.MAX_SAFE_INTEGER
      const rb = rankMap.get(b.slug) ?? Number.MAX_SAFE_INTEGER
      if (ra !== rb) return ra - rb
      return (b.winCupPct ?? 0) - (a.winCupPct ?? 0) || b.playoffPct - a.playoffPct
    })
  }

  return [...teams].sort((a, b) => {
    const cupDiff = (b.winCupPct ?? 0) - (a.winCupPct ?? 0)
    if (cupDiff !== 0) return cupDiff
    if (b.playoffPct !== a.playoffPct) return b.playoffPct - a.playoffPct
    if (a.avgSeed !== b.avgSeed) return a.avgSeed - b.avgSeed
    return a.currentRank - b.currentRank
  })
}
