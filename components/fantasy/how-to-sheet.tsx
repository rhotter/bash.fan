"use client"

import { ArrowUpRight, BookOpen, CircleHelp } from "lucide-react"
import { useState } from "react"
import { FantasyFaqAccordion, FantasyRulesSection, PickemRulesSection } from "@/components/fantasy/how-to-content"
import { IntentLink } from "@/components/intent-link"
import { Button } from "@/components/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { DEFAULT_FANTASY_CONFIG, type FantasyConfig } from "@/lib/fantasy/config"
import { fantasyHowToHref, formatCloseSchedule } from "@/lib/fantasy/how-to"
import { contestLabel } from "@/lib/fantasy/view-state"
import { cn } from "@/lib/utils"

export type HowToSheetSection = "fantasy" | "pickem" | "faq"

/**
 * In-context "How it works" drawer inspired by Splash Sports' rules overlay.
 * Opens over the active page (bottom sheet on phones, right drawer on desktop) so Managers can
 * inspect live scoring weights, Backup rules, and Pick'em tiebreakers without leaving the page
 * or losing unsaved picks.
 */
export function HowToSheet({
  config = DEFAULT_FANTASY_CONFIG,
  contest,
  defaultSection = "fantasy",
  triggerLabel = "How it works",
  triggerVariant = "outline",
  triggerSize = "sm",
  triggerClassName,
  showIcon = true,
  openFullGuideInNewTab = false,
}: {
  config?: FantasyConfig
  /** Optional contest key for labeling and preserving `?contest=` on full-guide links. */
  contest?: string
  /** Which tab opens first when the user clicks the trigger. */
  defaultSection?: HowToSheetSection
  triggerLabel?: string
  triggerVariant?: "outline" | "ghost" | "link" | "secondary"
  triggerSize?: "sm" | "default" | "lg"
  triggerClassName?: string
  showIcon?: boolean
  /** Open full-guide links in a new tab so pages with unsaved form state never navigate away. */
  openFullGuideInNewTab?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [section, setSection] = useState<HowToSheetSection>(defaultSection)

  function handleOpen() {
    setSection(defaultSection)
    setOpen(true)
  }

  const closeSchedule = formatCloseSchedule(config.lock)
  const fullGuideGame = section === "pickem" ? "pickem" : "fantasy"
  const fullGuideHref = fantasyHowToHref({ game: fullGuideGame, contest })
  const fullGuideLabel = section === "pickem" ? "Open full Pick'em guide" : "Open full Fantasy guide"

  return (
    <>
      <Button
        type="button"
        variant={triggerVariant}
        size={triggerSize}
        onClick={handleOpen}
        className={cn(triggerVariant === "link" && "h-auto p-0 text-xs font-medium text-foreground underline underline-offset-2", triggerClassName)}
      >
        {showIcon && <CircleHelp aria-hidden className="size-3.5 shrink-0" />}
        <span>{triggerLabel}</span>
      </Button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="bottom"
          className="max-h-[88dvh] gap-0 p-0 md:inset-y-0 md:left-auto md:right-0 md:top-0 md:h-full md:max-h-none md:w-[34rem] md:max-w-[92vw] md:border-l md:border-t-0"
        >
          <SheetHeader className="border-b border-border px-5 pb-3 pt-4 pr-11">
            <div className="flex flex-wrap items-center gap-2">
              <SheetTitle className="text-base font-semibold">How Fantasy &amp; Pick&apos;em work</SheetTitle>
              {contest && (
                <span className="rounded-full border border-border bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                  {contestLabel(contest)}
                </span>
              )}
            </div>
            <SheetDescription className="text-xs">
              Lineups and Predictions close {closeSchedule}. Your picks stay private until each Week closes.
            </SheetDescription>
          </SheetHeader>

          <Tabs
            value={section}
            onValueChange={(value) => setSection(value as HowToSheetSection)}
            className="flex min-h-0 flex-1 flex-col gap-0"
          >
            <div className="border-b border-border bg-muted/30 px-5 py-2.5">
              <TabsList className="w-full">
                <TabsTrigger value="fantasy" className="flex-1">
                  Fantasy
                </TabsTrigger>
                <TabsTrigger value="pickem" className="flex-1">
                  Pick&apos;em
                </TabsTrigger>
                <TabsTrigger value="faq" className="flex-1">
                  FAQ
                </TabsTrigger>
              </TabsList>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4">
              <TabsContent value="fantasy" className="mt-0">
                <FantasyRulesSection config={config} compact />
              </TabsContent>
              <TabsContent value="pickem" className="mt-0">
                <PickemRulesSection config={config} compact openLinksInNewTab={openFullGuideInNewTab} />
              </TabsContent>
              <TabsContent value="faq" className="mt-0">
                <FantasyFaqAccordion config={config} compact />
              </TabsContent>
            </div>
          </Tabs>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/40 px-5 py-3 text-xs">
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <BookOpen aria-hidden className="size-3.5 shrink-0" />
              <span>Want the full walkthrough?</span>
            </span>
            {openFullGuideInNewTab ? (
              <a
                href={fullGuideHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2 hover:text-foreground/80"
              >
                <span>{fullGuideLabel}</span>
                <ArrowUpRight aria-hidden className="size-3.5" />
              </a>
            ) : (
              <IntentLink
                href={fullGuideHref}
                onClick={() => setOpen(false)}
                className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-2 hover:text-foreground/80"
              >
                <span>{fullGuideLabel}</span>
              </IntentLink>
            )}
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
