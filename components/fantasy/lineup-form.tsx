"use client"

import { ChevronRight, CircleHelp } from "lucide-react"
import { useEffect, useRef, useState, type FormEvent } from "react"
import { HowToSheet } from "@/components/fantasy/how-to-sheet"
import { LineupSlotCard } from "@/components/fantasy/lineup-slot-card"
import { UnsavedBadge } from "@/components/fantasy/unsaved-badge"
import { TeamLogo } from "@/components/team-logo"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { errorMessage, fetchApi, readApiJson } from "@/lib/api-errors"
import type { FantasyConfig } from "@/lib/fantasy/config"
import { formatPoints } from "@/lib/fantasy/how-to"
import type { WeekForm } from "@/lib/fantasy/lineups"
import { saveRequest, type SaveTarget } from "@/components/fantasy/save-target"
import { buildSelectionGroups, playersForSlot, usesLabel, type SelectionOption } from "@/lib/fantasy/selection-options"
import { cn } from "@/lib/utils"
import type { Lineup, LineupError } from "@/lib/fantasy/scoring"
import type { WeekOverview } from "@/lib/fantasy/week"

/**
 * Choose a Player for one Lineup slot. A bottom sheet on phones and a side panel from 768px up.
 * Players with no uses left stay listed, disabled, so a Manager sees why they can't be selected.
 */
export function SelectionSheet({
  open,
  onOpenChange,
  title,
  overview,
  players,
  onSelect,
  allowAtCap = false,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  overview: WeekOverview
  players: SelectionOption[]
  onSelect: (playerId: number) => void
  /** Admins may choose a Player with no uses left, and are asked again when saving. */
  allowAtCap?: boolean
}) {
  const [query, setQuery] = useState("")
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set())
  const groups = buildSelectionGroups(overview, players, query)
  const isSearching = query.trim().length > 0
  const teamKey = (gameId: string, slug: string) => `${gameId}:${slug}`
  const allTeamKeys = groups.flatMap((group) => group.teams.map((team) => teamKey(group.gameId, team.slug)))
  const allExpanded = allTeamKeys.every((key) => !collapsed.has(key))

  function toggleTeam(key: string) {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function toggleAll() {
    setCollapsed(allExpanded ? new Set(allTeamKeys) : new Set())
  }

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      setQuery("")
      setCollapsed(new Set())
    }
    onOpenChange(nextOpen)
  }

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent
        side="bottom"
        className="max-h-[85dvh] md:inset-y-0 md:left-auto md:right-0 md:top-0 md:h-full md:max-h-none md:w-[28rem] md:border-l md:border-t-0"
      >
        <SheetHeader className="pb-0">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>Grouped by this Week&apos;s games. Tap a team to collapse or expand.</SheetDescription>
        </SheetHeader>
        <div className="flex items-center gap-2 px-4">
          <Input
            type="search"
            aria-label="Search Players"
            placeholder="Search Players"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {!isSearching && allTeamKeys.length > 1 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={allExpanded}
              onClick={toggleAll}
              className="shrink-0 px-2 text-xs text-muted-foreground"
            >
              {allExpanded ? "Collapse all" : "Expand all"}
            </Button>
          )}
        </div>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 pb-6">
          {groups.length === 0 && <p className="text-sm text-muted-foreground">No Players match.</p>}
          {groups.map((group) => (
            <section key={group.gameId} className="space-y-2">
              <h3 className="text-xs font-semibold text-muted-foreground">{group.label}</h3>
              {group.teams.map((team) => {
                const key = teamKey(group.gameId, team.slug)
                const expanded = isSearching || !collapsed.has(key)
                return (
                  <div key={key} className="overflow-hidden rounded-md border border-border bg-card">
                    <h4>
                      <button
                        type="button"
                        disabled={isSearching}
                        aria-expanded={expanded}
                        onClick={() => toggleTeam(key)}
                        className="flex w-full items-center gap-2 bg-muted/40 px-2.5 py-2 text-left text-sm font-semibold text-foreground transition-colors enabled:hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring disabled:cursor-default"
                      >
                        {!isSearching && (
                          <ChevronRight
                            aria-hidden
                            className={cn(
                              "size-4 shrink-0 text-muted-foreground transition-transform duration-150",
                              expanded && "rotate-90"
                            )}
                          />
                        )}
                        <TeamLogo slug={team.slug} name={team.name} size={18} />
                        <span className="min-w-0 flex-1 truncate">{team.name}</span>
                        <span className="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">
                          {team.players.length}
                          <span className="sr-only"> {team.players.length === 1 ? "Player" : "Players"}</span>
                        </span>
                      </button>
                    </h4>
                    {expanded && (
                      <ul className="divide-y divide-border border-t border-border">
                        {team.players.map((player) => (
                          <li key={player.id}>
                            <button
                              type="button"
                              disabled={player.disabled && !allowAtCap}
                              onClick={() => onSelect(player.id)}
                              className="flex w-full items-center gap-3 p-2.5 text-left text-sm focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 enabled:hover:bg-secondary"
                            >
                              <span className="min-w-0 flex-1 truncate font-medium">{player.name}</span>
                              <span className="shrink-0 text-xs text-muted-foreground">
                                {player.usesLeft !== null && <>{usesLabel(player.usesLeft)} · </>}
                                {player.pointsPerGame.toFixed(1)} pts/g
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )
              })}
            </section>
          ))}
        </div>
      </SheetContent>
    </Sheet>
  )
}

type SlotGroup = keyof Lineup
type Selections = Record<SlotGroup, string[]>

const GROUPS: { group: SlotGroup; label: string; count: (s: WeekForm["slots"]) => number }[] = [
  { group: "skaters", label: "Skater", count: (s) => s.skaters },
  { group: "goalies", label: "Goalie", count: (s) => s.goalies },
  { group: "skaterBackups", label: "Skater Backup", count: (s) => s.skaterBackups },
  { group: "goalieBackups", label: "Goalie Backup", count: (s) => s.goalieBackups },
]

const ERRORS: Record<LineupError, string> = {
  "skater-slots": "Fill every skater slot.",
  "goalie-slot": "Fill the goalie slot.",
  "too-many-backups": "That's too many Backups.",
  "duplicate-player": "A Player can appear only once in a Lineup.",
  "not-rostered": "One of these Players isn't on a roster this season.",
  "at-usage-cap": "One of these Players has no uses left.",
  "on-bye": "One of these Players has a Bye this Week.",
}

const isGoalieSlot = (group: SlotGroup) => group === "goalies" || group === "goalieBackups"
const isBackupSlot = (group: SlotGroup) => group === "skaterBackups" || group === "goalieBackups"

/** Each kind of slot is shown together, so a Backup sits beside the starters it covers. */
const SECTIONS: { title: string; kind: "skater" | "goalie"; groups: SlotGroup[] }[] = [
  { title: "Skaters", kind: "skater", groups: ["skaters", "skaterBackups"] },
  { title: "Goalie", kind: "goalie", groups: ["goalies", "goalieBackups"] },
]

/** Hover + mobile-tap quick scoring reminder beside the Skaters and Goalie section titles. */
function ScoringTooltip({ kind, weights }: { kind: "skater" | "goalie"; weights: FantasyConfig["weights"] }) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const openOnPointerDown = useRef<boolean | null>(null)

  const rows: { label: string; value: string }[] =
    kind === "skater"
      ? [
          { label: "Goal (G)", value: formatPoints(weights.skater.goal) },
          { label: "Assist (A)", value: formatPoints(weights.skater.assist) },
          {
            label: "Power-Play Goal (PPG)",
            value: weights.skater.ppg > 0 ? `${formatPoints(weights.skater.ppg)} bonus` : formatPoints(weights.skater.ppg),
          },
          {
            label: "Short-Handed Goal (SHG)",
            value: weights.skater.shg > 0 ? `${formatPoints(weights.skater.shg)} bonus` : formatPoints(weights.skater.shg),
          },
          { label: "Penalty Minute (PIM)", value: formatPoints(weights.skater.pim) },
        ]
      : [
          { label: "Save (SV)", value: formatPoints(weights.goalie.save) },
          { label: "Goal Against (GA)", value: formatPoints(weights.goalie.goalAgainst) },
          { label: "Win (W)", value: formatPoints(weights.goalie.win) },
          { label: "Shutout (SO)", value: formatPoints(weights.goalie.shutout) },
        ]

  const heading = kind === "skater" ? "Skater scoring" : "Goalie scoring"
  const buttonLabel = kind === "skater" ? "How skater scoring works" : "How goalie scoring works"
  const note =
    kind === "skater"
      ? "Skater slots count skater stats only."
      : "Goalie slots count goalie stats only."

  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          aria-label={buttonLabel}
          onPointerDown={(event) => {
            openOnPointerDown.current = open
            if (open) event.preventDefault()
          }}
          onPointerCancel={() => {
            openOnPointerDown.current = null
          }}
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            const wasOpen = event.detail > 0 ? openOnPointerDown.current : null
            openOnPointerDown.current = null
            setOpen((previous) => !(wasOpen ?? previous))
          }}
          className="-my-1 inline-flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring cursor-help touch-manipulation"
        >
          <CircleHelp aria-hidden className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent
        side="top"
        align="start"
        sideOffset={6}
        collisionPadding={8}
        className="w-56 max-w-[calc(100vw-1rem)] space-y-1.5 p-2.5 text-left"
        onClick={(event) => event.stopPropagation()}
        onPointerDownOutside={(event) => {
          if (triggerRef.current?.contains(event.target as Node)) event.preventDefault()
        }}
      >
        <p className="text-xs font-semibold">{heading}</p>
        <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-0.5 text-[11px] tabular-nums">
          {rows.map(({ label, value }) => (
            <div key={label} className="contents">
              <dt className="opacity-85">{label}</dt>
              <dd className="text-right font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="border-t border-background/20 pt-1 text-[11px] opacity-80">{note}</p>
      </TooltipContent>
    </Tooltip>
  )
}

function initialSelections(form: WeekForm): Selections {
  const selections = {} as Selections
  for (const { group, count } of GROUPS) {
    selections[group] = Array.from({ length: count(form.slots) }, (_, i) => String(form.lineup?.[group][i] ?? ""))
  }
  return selections
}

export function LineupFormPanel({
  form,
  onDirtyChange,
  ...target
}: {
  form: WeekForm
  /** Told whether there's something unsaved. Leaving the form counts as nothing unsaved. */
  onDirtyChange?: (dirty: boolean) => void
} & SaveTarget) {
  const isAdmin = target.adminUrl !== undefined
  const [selections, setSelections] = useState(() => initialSelections(form))
  const [everyGoalie, setEveryGoalie] = useState(false)
  const [saving, setSaving] = useState(false)
  const [editing, setEditing] = useState<{ group: SlotGroup; index: number } | null>(null)
  const [dirty, setDirty] = useState(false)
  const [canOverride, setCanOverride] = useState(false)
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null)

  useEffect(() => {
    onDirtyChange?.(dirty)
    return () => onDirtyChange?.(false)
  }, [dirty, onDirtyChange])

  const defaultGoalies = new Set(form.defaultGoalieIds)
  const chosen = new Set(Object.values(selections).flat().filter(Boolean))
  function select(group: SlotGroup, index: number, value: string) {
    setSelections({ ...selections, [group]: selections[group].map((old, i) => (i === index ? value : old)) })
    setMessage(null)
    setCanOverride(false)
    setDirty(true)
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    void save(false)
  }

  async function save(overrideCap: boolean) {
    setSaving(true)
    setMessage(null)
    setCanOverride(false)
    const lineup = Object.fromEntries(
      GROUPS.map(({ group }) => [group, selections[group].filter(Boolean).map(Number)])
    )
    try {
      const { url, init } = saveRequest(target, "lineup", {
        weekId: form.week.id,
        lineup,
        ...(isAdmin ? { overrideCap } : {}),
      })
      const response = await fetchApi(url, init)
      const body = await readApiJson(response)
      if (response.ok) {
        setDirty(false)
        setMessage({ text: isAdmin ? "Saved." : "Saved. You can keep editing until it closes.", failed: false })
        target.onSaved?.()
      }
      else if (response.status === 401 && !isAdmin) setMessage({ text: "This Manager Link is no longer valid. Ask an admin to reissue it.", failed: true })
      else if (body.errors) {
        setCanOverride(isAdmin && body.canOverride === true)
        setMessage({ text: (body.errors as LineupError[]).map((e) => ERRORS[e] ?? "That Lineup isn’t valid.").join(" "), failed: true })
      }
      else setMessage({ text: body.error ?? "Could not save the Lineup.", failed: true })
    } catch (err) {
      setMessage({ text: errorMessage(err), failed: true })
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={submit} className="mt-6">
      {/* Locked while saving, so nothing changed meanwhile can read as saved. */}
      <fieldset disabled={saving} className="min-w-0 space-y-6">
        <p className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-sm text-muted-foreground">
          <span>
            {!dirty && <>{form.lineup ? "Your saved Lineup is shown." : "No Lineup saved for this Week yet."} </>}
            Uses left count your other saved Weeks, later ones included.
          </span>
          {!isAdmin && (
            <HowToSheet
              config={form.config}
              contest={form.contest}
              defaultSection="fantasy"
              triggerLabel="Scoring & Backup rules"
              triggerVariant="link"
              showIcon={false}
              openFullGuideInNewTab
            />
          )}
        </p>

        {SECTIONS.filter(({ groups }) =>
          groups.some((group) => GROUPS.find((g) => g.group === group)!.count(form.slots) > 0)
        ).map(({ title, kind, groups }) => (
          <fieldset key={title} className="min-w-0">
            <legend className="sr-only">{title}</legend>
            <div className="mb-2 flex items-center gap-0.5">
              <span aria-hidden className="text-sm font-semibold">
                {title}
              </span>
              <ScoringTooltip kind={kind} weights={form.config.weights} />
            </div>
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {groups.flatMap((group) => {
                const { label } = GROUPS.find((g) => g.group === group)!
                const backup = isBackupSlot(group)
                return selections[group].map((value, index) => {
                  const number = selections[group].length > 1 ? ` ${index + 1}` : ""
                  const player = form.players.find((p) => String(p.id) === value)
                  return (
                    <li key={`${group}-${index}`}>
                      <LineupSlotCard
                        slot={`${label}${number}`}
                        title={`${backup ? "Backup" : label}${number}`}
                        backup={backup}
                        optional={backup || (group === "goalies" && form.goalieSlotOptional)}
                        player={player}
                        missing={!player && value !== ""}
                        usesLeft={(isGoalieSlot(group) ? player?.goalieUsesLeft : player?.skaterUsesLeft) ?? null}
                        pointsPerGame={(isGoalieSlot(group) ? player?.goaliePointsPerGame : player?.skaterPointsPerGame) ?? 0}
                        overview={form.overview}
                        onClick={() => setEditing({ group, index })}
                      />
                    </li>
                  )
                })
              })}
            </ul>
            {title === "Goalie" && (
              <div className="mt-3 flex items-center gap-2">
                <Checkbox
                  id="every-goalie"
                  checked={everyGoalie}
                  onCheckedChange={(checked) => setEveryGoalie(checked === true)}
                />
                <Label htmlFor="every-goalie" className="font-normal">Show every rostered Player in goalie slots</Label>
              </div>
            )}
          </fieldset>
        ))}

        {editing && (
          <SelectionSheet
            open
            onOpenChange={(open) => !open && setEditing(null)}
            title={`${GROUPS.find((g) => g.group === editing.group)!.label} ${editing.index + 1}`}
            overview={form.overview}
            allowAtCap={isAdmin}
            players={playersForSlot({
              players: form.players,
              goalieSlot: isGoalieSlot(editing.group),
              chosen: new Set([...chosen].map(Number)),
              current: Number(selections[editing.group][editing.index]) || null,
              defaultGoalieIds: defaultGoalies,
              everyGoalie,
            })}
            onSelect={(playerId) => {
              select(editing.group, editing.index, String(playerId))
              setEditing(null)
            }}
          />
        )}

        {message && (
          <p role={message.failed ? "alert" : "status"} className={message.failed ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
            {message.text}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={saving}>{saving ? "Saving…" : "Save Lineup"}</Button>
          {canOverride && (
            <Button type="button" variant="outline" disabled={saving} onClick={() => void save(true)}>
              Save over the cap
            </Button>
          )}
          {dirty && <UnsavedBadge />}
        </div>
      </fieldset>
    </form>
  )
}
