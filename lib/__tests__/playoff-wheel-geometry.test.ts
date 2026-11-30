import { describe, expect, it } from "vitest"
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
import type { TeamOddsRow } from "@/lib/playoff-odds-types"

function makeTeam(overrides: Partial<TeamOddsRow> & { slug: string; name: string }): TeamOddsRow {
  return {
    currentRank: 1,
    gp: 10,
    gamesRemaining: 4,
    gamesInHand: 0,
    w: 5,
    otw: 0,
    sow: 0,
    otl: 0,
    l: 5,
    row: 5,
    pts: 15,
    gf: 30,
    ga: 30,
    gd: 0,
    playoffPct: 50,
    playoffDelta: null,
    clinched: false,
    eliminated: false,
    directByePct: 0,
    playInPct: 0,
    seedPcts: [100],
    avgSeed: 3,
    avgSeedDelta: null,
    bestSeed: 1,
    worstSeed: 6,
    strength: 0.5,
    rawPythPct: 0.5,
    actualPtsPct: 0.5,
    luckDelta: 0,
    avgAttendance: null,
    attendanceTier: null,
    fullStrength: 0.5,
    attendanceDelta: 0,
    rpi: 0.5,
    rpiRank: 1,
    lastGame: null,
    nextGame: null,
    whatIfRows: [],
    ...overrides,
  }
}

describe("playoff-wheel-geometry", () => {
  it("maps polar coordinates clockwise starting at 12 o'clock (0 deg = top)", () => {
    const top = polarToCartesian(360, 360, 100, 0)
    expect(top.x).toBeCloseTo(360, 5)
    expect(top.y).toBeCloseTo(260, 5)

    const right = polarToCartesian(360, 360, 100, 90)
    expect(right.x).toBeCloseTo(460, 5)
    expect(right.y).toBeCloseTo(360, 5)

    const bottom = polarToCartesian(360, 360, 100, 180)
    expect(bottom.x).toBeCloseTo(360, 5)
    expect(bottom.y).toBeCloseTo(460, 5)

    const left = polarToCartesian(360, 360, 100, 270)
    expect(left.x).toBeCloseTo(260, 5)
    expect(left.y).toBeCloseTo(360, 5)
  })

  it("generates valid annular sector paths and uses non-degenerate dual-half-arcs for 360 deg full rings", () => {
    const quarter = annularSectorPath(360, 360, 100, 150, 0, 90)
    expect(quarter).toContain("M ")
    expect(quarter).toContain("A 150 150")
    expect(quarter).toContain("A 100 100")
    expect(quarter).not.toContain("NaN")

    // Full 360 deg (e.g. clinched 100% champion ring) must emit two 180 deg arcs per boundary
    const full = annularSectorPath(360, 360, 52, 100, 0, 360)
    expect(full).not.toContain("NaN")
    expect(full.match(/A 100 100/g)?.length).toBe(2)
    expect(full.match(/A 52 52/g)?.length).toBe(2)

    const nearFull = annularSectorPath(360, 360, 52, 100, 0, 359.995)
    expect(nearFull.match(/A 100 100/g)?.length).toBe(2)
  })

  it("computes monotonically inward ring radii for 2, 3, and 4 rings", () => {
    for (const count of [2, 3, 4]) {
      const rings = computeRingRadii(count, 52, 252, 2.5)
      expect(rings).toHaveLength(count)
      expect(rings[0].outerR).toBeCloseTo(252, 5)
      expect(rings[count - 1].innerR).toBeCloseTo(52, 5)
      for (let i = 0; i < count; i++) {
        expect(rings[i].outerR).toBeGreaterThan(rings[i].innerR)
        expect(rings[i].midR).toBeCloseTo((rings[i].innerR + rings[i].outerR) / 2, 5)
        if (i > 0) {
          expect(rings[i - 1].innerR - rings[i].outerR).toBeCloseTo(2.5, 5)
        }
      }
    }
    expect(computeRingRadii(0)).toEqual([])
  })

  it("steps slice colors brighter from outer to inner rings and chooses WCAG-contrasting text + light outlines", () => {
    // Dark / saturated team color (Rink Rats blue)
    const outer = getRingSliceColors("#365DA6", 0, 4)
    const inner = getRingSliceColors("#365DA6", 3, 4)
    expect(outer.fill).not.toBe(inner.fill)
    expect(inner.fill.toLowerCase()).toBe("#365da6")
    expect(outer.textColor).toBe("#ffffff")
    expect(inner.textColor).toBe("#ffffff")
    expect(inner.stroke).toBeNull()

    // Very light team colors (Roadrunners white, Yetis gray, Loons yellow)
    for (const lightHex of ["#F9FAFB", "#D3D3D3", "#E5D500"]) {
      const innerLight = getRingSliceColors(lightHex, 3, 4)
      expect(innerLight.textColor).toBe("#111827")
      expect(innerLight.stroke).not.toBeNull()
    }

    // Saturated bright red (No ReGretzkys #F11616) keeps crisp white text across all 4 rings
    for (let ringIdx = 0; ringIdx < 4; ringIdx++) {
      expect(getRingSliceColors("#F11616", ringIdx, 4).textColor).toBe("#ffffff")
    }
  })

  it("nudges inline labels away from the 12 o'clock ring title pill dynamically per ring radius", () => {
    // Slice crossing 12 o'clock (350 deg .. 50 deg = 60 deg span) on inner ring (rMid = 76, pillHalfWidth = 30 -> avoid ~27 deg)
    const placed = computeLabelPlacement(350, 410, 76, 30)
    expect(placed).not.toBeNull()
    // Should be nudged cleanly past +27 deg on the wider right side (around ~39 deg)
    expect(placed!.angleDeg).toBeGreaterThan(28)
    expect(placed!.angleDeg).toBeLessThan(50)

    // Narrow slice (< 15 deg) hides inline label
    expect(computeLabelPlacement(120, 132, 225, 45)).toBeNull()

    // Wide unobstructed slice at 6 o'clock stays centered at midpoint
    const bottom = computeLabelPlacement(150, 210, 225, 45)
    expect(bottom).not.toBeNull()
    expect(bottom!.angleDeg).toBeCloseTo(180, 5)
  })

  it("repels adjacent perimeter logo angles to avoid collisions while leaving well-spaced logos untouched", () => {
    const spaced = resolveLogoAngles(
      [
        { slug: "a", targetDeg: 30 },
        { slug: "b", targetDeg: 150 },
        { slug: "c", targetDeg: 270 },
      ],
      18
    )
    expect(spaced[0].placedDeg).toBeCloseTo(30, 5)
    expect(spaced[1].placedDeg).toBeCloseTo(150, 5)
    expect(spaced[2].placedDeg).toBeCloseTo(270, 5)

    const crowded = resolveLogoAngles(
      [
        { slug: "a", targetDeg: 200 },
        { slug: "b", targetDeg: 203 },
        { slug: "c", targetDeg: 206 },
      ],
      18
    )
    expect(crowded[1].placedDeg - crowded[0].placedDeg).toBeGreaterThanOrEqual(17.9)
    expect(crowded[2].placedDeg - crowded[1].placedDeg).toBeGreaterThanOrEqual(17.9)

    // Wrap-around cluster straddling 0/360 deg must stay near 12 o'clock (never teleport ~180 deg)
    const circularDist = (a: number, b: number) => {
      const d = Math.abs(a - b) % 360
      return Math.min(d, 360 - d)
    }
    const straddle = resolveLogoAngles(
      [
        { slug: "lead", targetDeg: 35 },
        { slug: "bubble1", targetDeg: 348 },
        { slug: "bubble2", targetDeg: 357 },
      ],
      20
    )
    expect(circularDist(straddle[1].placedDeg, 348)).toBeLessThan(20)
    expect(circularDist(straddle[2].placedDeg, 357)).toBeLessThan(20)
    expect(circularDist(straddle[1].placedDeg, straddle[2].placedDeg)).toBeGreaterThanOrEqual(19.9)

    const wrapCluster = resolveLogoAngles(
      [
        { slug: "c1", targetDeg: 2 },
        { slug: "c2", targetDeg: 5 },
        { slug: "c3", targetDeg: 355 },
      ],
      20
    )
    expect(circularDist(wrapCluster[0].placedDeg, wrapCluster[1].placedDeg)).toBeGreaterThanOrEqual(19.9)
    expect(circularDist(wrapCluster[0].placedDeg, wrapCluster[2].placedDeg)).toBeGreaterThanOrEqual(19.9)
    expect(circularDist(wrapCluster[1].placedDeg, wrapCluster[2].placedDeg)).toBeGreaterThanOrEqual(19.9)
    expect(circularDist(wrapCluster[2].placedDeg, 355)).toBeLessThan(25)
  })

  it("formats slice percentages cleanly and anchors What-If clock order to baselineTeamOrder", () => {
    expect(formatWheelSlicePct(100, 60)).toBe("100%")
    expect(formatWheelSlicePct(0.04, 30)).toBe("<0.1%")
    expect(formatWheelSlicePct(24.36, 35)).toBe("24.4%")
    expect(formatWheelSlicePct(24.36, 18)).toBe("24%")

    const teams = [
      makeTeam({ slug: "loons", name: "Loons", winCupPct: 12, playoffPct: 80, avgSeed: 3 }),
      makeTeam({ slug: "seals", name: "Seals", winCupPct: 35, playoffPct: 95, avgSeed: 1.5 }),
      makeTeam({ slug: "yetis", name: "Yetis", winCupPct: 22, playoffPct: 90, avgSeed: 2.1 }),
    ]
    const defaultOrder = computeWheelTeamOrder(teams)
    expect(defaultOrder.map((t) => t.slug)).toEqual(["seals", "yetis", "loons"])

    // Baseline order preserved during What-If even if winCupPct changed
    const anchored = computeWheelTeamOrder(teams, ["loons", "seals", "yetis"])
    expect(anchored.map((t) => t.slug)).toEqual(["loons", "seals", "yetis"])
  })
})
