"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { ChevronRight, RotateCcw, Sparkles } from "lucide-react"
import { LoadingState } from "@/components/loading-state"
import { ErrorNotice } from "@/components/error-notice"
import { PlayoffOddsTable } from "@/components/playoff-odds-table"
import { TeamOddsPanel } from "@/components/team-odds-panel"
import { BigGamesSection } from "@/components/big-games-section"
import { PlayoffOddsMethodology } from "@/components/playoff-odds-methodology"
import { PlayoffOddsLeagueCharts } from "@/components/playoff-odds-league-charts"
import { PlayoffOddsWheel } from "@/components/playoff-odds-wheel"
import { PlayoffOddsFilterBar, STATS_MODEL_OPTIONS } from "@/components/playoff-odds-filter-bar"
import { usePlayoffOdds } from "@/lib/hockey-data"
import { CLIENT_WHATIF_ITERATIONS, computePlayoffOdds } from "@/lib/playoff-odds"
import { computeWheelTeamOrder } from "@/lib/playoff-wheel-geometry"
import { isGoalWeightedMode } from "@/lib/playoff-odds-types"
import { cn } from "@/lib/utils"
import type {
  AttendanceTier,
  BigGameOutcomeKey,
  GameAttendanceOverride,
  PlayoffOddsChartView,
  PlayoffOddsMode,
  PlayoffOddsSnapshot,
} from "@/lib/playoff-odds-types"

const LEAGUE_CHART_TABS: ReadonlyArray<{ id: PlayoffOddsChartView; label: string }> = [
  { id: "trends", label: "Season Trends" },
  { id: "wheel", label: "Championship Wheel" },
]

export function PlayoffOddsView({
  season,
  initialMode = "weighted",
  initialTeam,
  initialChart = "trends",
  initialData,
  onUrlStateChange,
}: {
  season?: string
  initialMode?: PlayoffOddsMode
  initialTeam?: string
  initialChart?: PlayoffOddsChartView
  initialData?: PlayoffOddsSnapshot
  onUrlStateChange?: (next: {
    mode: PlayoffOddsMode
    team?: string
    chart?: PlayoffOddsChartView
  }) => void
}) {
  const [mode, setMode] = useState<PlayoffOddsMode>(initialMode)
  const [selectedTeamSlug, setSelectedTeamSlug] = useState<string | null>(initialTeam ?? null)
  const [chartView, setChartView] = useState<PlayoffOddsChartView>(initialChart)
  const [lockedOutcomes, setLockedOutcomes] = useState<Record<string, BigGameOutcomeKey>>({})
  const [attendanceOverrides, setAttendanceOverrides] = useState<Record<string, GameAttendanceOverride>>({})
  const [highlightedSlug, setHighlightedSlug] = useState<string | null>(null)
  const [modeSwitchOrigin, setModeSwitchOrigin] = useState<{
    seasonKey: string
    snapshotSeasonId: string
  } | null>(null)
  const chartTabRefs = useRef<Array<HTMLButtonElement | null>>([])

  useEffect(() => {
    setMode(initialMode)
    if (!isGoalWeightedMode(initialMode)) {
      setAttendanceOverrides({})
    }
  }, [initialMode])

  useEffect(() => {
    setSelectedTeamSlug(initialTeam ?? null)
  }, [initialTeam])

  useEffect(() => {
    setChartView(initialChart)
  }, [initialChart])

  // Clear What-If state if user switches seasons
  useEffect(() => {
    setLockedOutcomes({})
    setAttendanceOverrides({})
  }, [season])

  const {
    snapshot: baselineSnapshot,
    isLoading,
    isStaleData,
    isError,
    errorMessage,
    refresh,
  } = usePlayoffOdds(season, mode, initialData)

  const handleModeChange = useCallback(
    (nextMode: PlayoffOddsMode) => {
      if (baselineSnapshot && !isStaleData) {
        setModeSwitchOrigin({
          seasonKey: season ?? "__current__",
          snapshotSeasonId: baselineSnapshot.seasonId,
        })
      }
      setMode(nextMode)
      if (!isGoalWeightedMode(nextMode)) {
        setAttendanceOverrides({})
      }
      onUrlStateChange?.({
        mode: nextMode,
        team: selectedTeamSlug ?? undefined,
        chart: chartView,
      })
    },
    [baselineSnapshot, isStaleData, season, onUrlStateChange, selectedTeamSlug, chartView]
  )

  const handleSelectTeam = useCallback(
    (slug: string | null) => {
      setSelectedTeamSlug(slug)
      setHighlightedSlug(null)
      onUrlStateChange?.({ mode, team: slug ?? undefined, chart: chartView })
    },
    [mode, chartView, onUrlStateChange]
  )

  const handleChartViewChange = useCallback(
    (nextChart: PlayoffOddsChartView) => {
      setChartView(nextChart)
      onUrlStateChange?.({
        mode,
        team: selectedTeamSlug ?? undefined,
        chart: nextChart,
      })
    },
    [mode, selectedTeamSlug, onUrlStateChange]
  )

  // Selecting a team from a table row lower on the page should bring the team view into view
  const teamSelectorRef = useRef<HTMLDivElement | null>(null)
  const handleSelectTeamFromTable = useCallback(
    (slug: string | null) => {
      handleSelectTeam(slug)
      if (slug) {
        requestAnimationFrame(() => {
          teamSelectorRef.current?.scrollIntoView?.({ behavior: "smooth", block: "start" })
        })
      }
    },
    [handleSelectTeam]
  )

  const handleToggleOutcome = useCallback((gameId: string, outcome: BigGameOutcomeKey) => {
    const isLocking = lockedOutcomes[gameId] !== outcome
    setLockedOutcomes((prev) => {
      const next = { ...prev }
      if (next[gameId] === outcome) {
        delete next[gameId]
      } else {
        next[gameId] = outcome
      }
      return next
    })
    if (isLocking) {
      setAttendanceOverrides((prev) => {
        if (!(gameId in prev)) return prev
        const next = { ...prev }
        delete next[gameId]
        return next
      })
    }
  }, [lockedOutcomes])

  const handleChangeAttendanceOverride = useCallback(
    (gameId: string, side: "away" | "home", tier: AttendanceTier | null) => {
      if (!isGoalWeightedMode(mode)) return
      setAttendanceOverrides((prev) => {
        const current = prev[gameId] ?? {}
        const updated: GameAttendanceOverride = { ...current }
        if (tier === null) {
          delete updated[side]
        } else {
          updated[side] = tier
        }
        const next = { ...prev }
        if (!updated.away && !updated.home) {
          delete next[gameId]
        } else {
          next[gameId] = updated
        }
        return next
      })
    },
    [mode]
  )

  const handleClearLocked = useCallback(() => {
    setLockedOutcomes({})
  }, [])

  const handleClearWhatIf = useCallback(() => {
    setLockedOutcomes({})
    setAttendanceOverrides({})
  }, [])

  const allUpcomingGames = useMemo(
    () => (baselineSnapshot ? baselineSnapshot.regularGames.filter((g) => g.status !== "final") : []),
    [baselineSnapshot]
  )

  const upcomingIds = useMemo(
    () => new Set(allUpcomingGames.map((g) => g.id)),
    [allUpcomingGames]
  )

  // Drop any locked outcome whose game finalized during an SWR refresh
  const effectiveLockedOutcomes = useMemo(() => {
    const filtered: Record<string, BigGameOutcomeKey> = {}
    for (const [gid, outcome] of Object.entries(lockedOutcomes)) {
      if (upcomingIds.has(gid)) filtered[gid] = outcome
    }
    return filtered
  }, [lockedOutcomes, upcomingIds])

  const baselineMatchesRequest = Boolean(
    baselineSnapshot &&
      !isStaleData &&
      baselineSnapshot.mode === mode &&
      (!season || baselineSnapshot.seasonId === season)
  )

  const lockedCount = Object.keys(effectiveLockedOutcomes).length
  const effectiveMode = baselineMatchesRequest ? mode : (baselineSnapshot?.mode ?? mode)
  const isWeightedFamily = isGoalWeightedMode(mode) && isGoalWeightedMode(effectiveMode)

  const uiAttendanceOverrides = useMemo(() => {
    if (!isWeightedFamily) return {}
    const filtered: Record<string, GameAttendanceOverride> = {}
    for (const [gid, ov] of Object.entries(attendanceOverrides)) {
      if (upcomingIds.has(gid) && !(gid in effectiveLockedOutcomes) && (ov.away || ov.home)) {
        filtered[gid] = ov
      }
    }
    return filtered
  }, [isWeightedFamily, attendanceOverrides, upcomingIds, effectiveLockedOutcomes])

  // Only count/simulate net non-neutral overrides where away tier differs from home tier
  const effectiveAttendanceOverrides = useMemo(() => {
    const filtered: Record<string, GameAttendanceOverride> = {}
    for (const [gid, ov] of Object.entries(uiAttendanceOverrides)) {
      const awayTier = ov.away ?? "avg"
      const homeTier = ov.home ?? "avg"
      if (awayTier !== homeTier) {
        filtered[gid] = { away: awayTier, home: homeTier }
      }
    }
    return filtered
  }, [uiAttendanceOverrides])

  const attendanceOverrideCount = Object.keys(effectiveAttendanceOverrides).length
  const hasWhatIf = lockedCount > 0 || attendanceOverrideCount > 0

  // Instant client-side What-If re-simulation when any What-If scenario is active
  const activeSnapshot = useMemo(() => {
    if (!baselineSnapshot) return null
    if (!hasWhatIf) return baselineSnapshot

    const whatIfSnap = computePlayoffOdds({
      seasonId: baselineSnapshot.seasonId,
      seasonName: baselineSnapshot.seasonName,
      seasonType: baselineSnapshot.seasonType,
      seasonStatus: baselineSnapshot.seasonStatus,
      configuredPlayoffTeams: baselineSnapshot.format.playoffSpots,
      resolvedFormat: baselineSnapshot.format,
      games: baselineSnapshot.regularGames,
      playoffGames: baselineSnapshot.playoffGames,
      mode: baselineMatchesRequest ? mode : baselineSnapshot.mode,
      iterations: CLIENT_WHATIF_ITERATIONS,
      includeTimeline: false,
      includeTailProbes: true,
      lockedOutcomes: effectiveLockedOutcomes,
      gameAttendanceOverrides: effectiveAttendanceOverrides,
    })

    // Keep baseline season timeline available in the team breakdown chart
    return {
      ...whatIfSnap,
      timeline: baselineSnapshot.timeline,
      teamColors: baselineSnapshot.teamColors,
    }
  }, [
    baselineSnapshot,
    baselineMatchesRequest,
    hasWhatIf,
    effectiveLockedOutcomes,
    effectiveAttendanceOverrides,
    mode,
  ])

  const baselineTeamsBySlug = useMemo(() => {
    if (!baselineSnapshot || !baselineMatchesRequest || !hasWhatIf) return undefined
    return new Map(baselineSnapshot.teams.map((t) => [t.slug, t]))
  }, [baselineSnapshot, baselineMatchesRequest, hasWhatIf])

  const baselineWheelTeamOrder = useMemo(() => {
    if (!baselineSnapshot || !hasWhatIf) return undefined
    return computeWheelTeamOrder(baselineSnapshot.teams).map((t) => t.slug)
  }, [baselineSnapshot, hasWhatIf])

  if (season === "all") {
    return (
      <div className="flex items-center justify-center py-16">
        <p className="text-xs text-muted-foreground">
          Playoff odds are not available for All Time view. Select a specific season.
        </p>
      </div>
    )
  }

  if (isLoading && !activeSnapshot) {
    return <LoadingState variant="table" label="Running Monte Carlo playoff simulations…" />
  }

  const currentSeasonKey = season ?? "__current__"
  const modeOrSeasonFetchFailed = isError && !baselineMatchesRequest
  const isSameSeasonModeFailure =
    modeOrSeasonFetchFailed &&
    Boolean(
      activeSnapshot &&
        activeSnapshot.teams.length > 0 &&
        activeSnapshot.mode !== mode &&
        modeSwitchOrigin !== null &&
        modeSwitchOrigin.seasonKey === currentSeasonKey &&
        modeSwitchOrigin.snapshotSeasonId === activeSnapshot.seasonId
    )

  if (
    isError &&
    (!activeSnapshot ||
      activeSnapshot.teams.length === 0 ||
      (modeOrSeasonFetchFailed && !isSameSeasonModeFailure))
  ) {
    return (
      <ErrorNotice
        message={errorMessage ?? "Unable to load playoff odds right now."}
        onRetry={() => {
          void refresh()
        }}
      />
    )
  }

  if (!activeSnapshot || activeSnapshot.teams.length === 0) {
    return (
      <div className="flex items-center justify-center py-16">
        <p className="text-xs text-muted-foreground">No regular-season schedule data available for this season.</p>
      </div>
    )
  }

  const selectedTeam =
    selectedTeamSlug ? activeSnapshot.teams.find((t) => t.slug === selectedTeamSlug) ?? null : null
  const activeModel = STATS_MODEL_OPTIONS.find((o) => o.value === mode) ?? STATS_MODEL_OPTIONS[0]
  const teamOptions = [...activeSnapshot.teams]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((t) => ({ slug: t.slug, name: t.name }))
  const isSeasonComplete =
    !hasWhatIf &&
    (activeSnapshot.seasonStatus === "completed" || activeSnapshot.gamesRemaining === 0)
  const showBigGames = !isSeasonComplete
  const showAttendanceWhatIf = isWeightedFamily && activeSnapshot.gamesRemaining > 0
  const bannerParts = [
    lockedCount > 0 ? `${lockedCount} ${lockedCount === 1 ? "game" : "games"} locked` : null,
    attendanceOverrideCount > 0
      ? `${attendanceOverrideCount} bench ${attendanceOverrideCount === 1 ? "override" : "overrides"}`
      : null,
  ].filter(Boolean)

  return (
    <div className="flex flex-col gap-6">
      {/* Teams / Stats Model filter bar + season header.
          Always mounted so users can switch back from a failed model fetch. */}
      <div className="space-y-5">
        <div ref={teamSelectorRef} className="scroll-mt-20">
          <PlayoffOddsFilterBar
            teams={teamOptions}
            teamValue={selectedTeam ? selectedTeam.slug : null}
            onTeamChange={handleSelectTeam}
            mode={mode}
            onModeChange={handleModeChange}
          />
        </div>

        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-base font-semibold text-foreground">{activeSnapshot.seasonName} playoff odds</h2>
            {isSeasonComplete && (
              <span className="inline-flex items-center rounded-full border border-border bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                Final regular season
              </span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            We ran{" "}
            {activeSnapshot.iterations >= 1000
              ? `${Math.round(activeSnapshot.iterations / 1000)}k`
              : activeSnapshot.iterations.toLocaleString()}{" "}
            simulations for {STATS_MODEL_OPTIONS.length} different models.
            {activeSnapshot.endedEarly && <span className="font-medium text-foreground"> Season ended early.</span>}
          </p>
          <details className="group sm:hidden">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
              <span>About the Model: {activeModel.label}</span>
              <ChevronRight className="h-3.5 w-3.5 transition-transform group-open:rotate-90" aria-hidden="true" />
            </summary>
            <p className="mt-1 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{activeModel.label}:</span> {activeModel.hint}
            </p>
          </details>
          <p id="playoff-odds-stats-model-hint" className="hidden text-xs text-muted-foreground sm:block">
            <span className="font-medium text-foreground">{activeModel.label}:</span> {activeModel.hint}
          </p>
        </div>
      </div>

      {modeOrSeasonFetchFailed ? (
        <ErrorNotice
          message={errorMessage ?? "Unable to load playoff odds for this view right now."}
          onRetry={() => {
            void refresh()
          }}
        />
      ) : (
        <>
          {/* Non-blocking error notice if background refresh fails while showing matching cached data */}
          {isError && (
            <ErrorNotice
              message={errorMessage ?? "Unable to refresh playoff odds right now."}
              onRetry={() => {
                void refresh()
              }}
            />
          )}

          {/* Active What-If Scenario Banner */}
          {hasWhatIf && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/40 bg-primary/[0.06] px-3.5 py-2.5 text-xs"
            >
              <div className="flex items-center gap-2 text-foreground">
                <Sparkles className="h-4 w-4 shrink-0 text-primary" />
                <span>
                  <span className="font-semibold">What-If scenario active</span> ({bannerParts.join(" · ")}) —
                  Projected odds updated.
                </span>
              </div>
              <button
                type="button"
                onClick={handleClearWhatIf}
                className="inline-flex items-center gap-1 rounded-md bg-primary px-3 py-1 text-[11px] font-semibold text-primary-foreground hover:bg-primary/90 transition-colors cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" />
                Reset What-If
              </button>
            </div>
          )}

          {selectedTeam ? (
            <>
              {/* Team view */}
              <TeamOddsPanel
                team={selectedTeam}
                snapshot={activeSnapshot}
                isWhatIfActive={hasWhatIf}
              />

              {showBigGames && (
                <BigGamesSection
                  snapshot={activeSnapshot}
                  lockedOutcomes={effectiveLockedOutcomes}
                  onToggleOutcome={handleToggleOutcome}
                  onClearLocked={handleClearLocked}
                  allUpcomingGames={allUpcomingGames}
                  lockedTeamSlug={selectedTeam.slug}
                  baselineTeam={baselineTeamsBySlug?.get(selectedTeam.slug)}
                  whatIfTeam={selectedTeam}
                  showAttendanceWhatIf={showAttendanceWhatIf}
                  attendanceOverrides={uiAttendanceOverrides}
                  onChangeAttendanceOverride={handleChangeAttendanceOverride}
                  isWhatIfActive={hasWhatIf}
                />
              )}
            </>
          ) : (
            <>
              {/* All teams: League visualization switcher (Season Trends default | Championship Wheel) */}
              <div className="space-y-3">
                <div className="flex items-center gap-1">
                  <div
                    role="tablist"
                    aria-label="League visualization"
                    className="inline-flex flex-nowrap items-center gap-0.5 overflow-x-auto rounded-md border border-border/60 bg-muted/40 p-0.5 text-xs"
                  >
                    {LEAGUE_CHART_TABS.map((tab, idx) => {
                      const active = chartView === tab.id
                      return (
                        <button
                          key={tab.id}
                          ref={(el) => {
                            chartTabRefs.current[idx] = el
                          }}
                          id={`league-chart-tab-${tab.id}`}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          tabIndex={active ? 0 : -1}
                          onClick={() => handleChartViewChange(tab.id)}
                          onKeyDown={(e) => {
                            let nextIdx: number
                            if (e.key === "ArrowRight") nextIdx = (idx + 1) % LEAGUE_CHART_TABS.length
                            else if (e.key === "ArrowLeft")
                              nextIdx = (idx - 1 + LEAGUE_CHART_TABS.length) % LEAGUE_CHART_TABS.length
                            else if (e.key === "Home") nextIdx = 0
                            else if (e.key === "End") nextIdx = LEAGUE_CHART_TABS.length - 1
                            else return
                            e.preventDefault()
                            handleChartViewChange(LEAGUE_CHART_TABS[nextIdx].id)
                            chartTabRefs.current[nextIdx]?.focus()
                          }}
                          className={cn(
                            "relative cursor-pointer whitespace-nowrap rounded px-3 py-1.5 text-[11px] font-medium transition-colors",
                            "aria-selected:after:content-[''] aria-selected:after:absolute aria-selected:after:inset-x-2 aria-selected:after:bottom-0 aria-selected:after:border-b-2 aria-selected:after:border-foreground",
                            active
                              ? "bg-card text-foreground shadow-xs"
                              : "text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {tab.label}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div
                  role="tabpanel"
                  aria-labelledby={`league-chart-tab-${chartView}`}
                >
                  {chartView === "wheel" ? (
                    <PlayoffOddsWheel
                      snapshot={activeSnapshot}
                      highlightedSlug={highlightedSlug}
                      onHighlight={setHighlightedSlug}
                      onSelectTeam={(slug) => handleSelectTeamFromTable(slug)}
                      baselineTeamOrder={baselineWheelTeamOrder}
                      isWhatIfActive={hasWhatIf}
                    />
                  ) : (
                    <PlayoffOddsLeagueCharts
                      snapshot={activeSnapshot}
                      highlightedSlug={highlightedSlug}
                      onHighlight={setHighlightedSlug}
                      isWhatIfActive={hasWhatIf}
                    />
                  )}
                </div>
              </div>

              {/* Playoff Odds & Seed Distribution Table */}
              <PlayoffOddsTable
                snapshot={activeSnapshot}
                baselineTeamsBySlug={baselineTeamsBySlug}
                selectedTeamSlug={selectedTeamSlug}
                onSelectTeam={handleSelectTeamFromTable}
                highlightedSlug={highlightedSlug}
                onHighlightTeam={setHighlightedSlug}
              />

              {/* This week's games ("Who should we root for?") */}
              {showBigGames && (
                <BigGamesSection
                  snapshot={activeSnapshot}
                  lockedOutcomes={effectiveLockedOutcomes}
                  onToggleOutcome={handleToggleOutcome}
                  onClearLocked={handleClearLocked}
                  allUpcomingGames={allUpcomingGames}
                  showAttendanceWhatIf={showAttendanceWhatIf}
                  attendanceOverrides={uiAttendanceOverrides}
                  onChangeAttendanceOverride={handleChangeAttendanceOverride}
                  isWhatIfActive={hasWhatIf}
                />
              )}
            </>
          )}

          {/* Collapsible Methodology Disclosure */}
          <PlayoffOddsMethodology snapshot={activeSnapshot} />
        </>
      )}
    </div>
  )
}
