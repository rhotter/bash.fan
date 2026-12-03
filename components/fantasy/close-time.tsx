"use client"

import { Clock } from "lucide-react"
import { useEffect, useState } from "react"
import { instantLabel } from "@/lib/fantasy/view-state"

function timeLeft(ms: number) {
  if (ms <= 0) return "Closed. Reload to see your picks."
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return "<1m"
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  if (days > 0) return `${days}d ${hours}h`
  if (hours > 0) return `${hours}h ${minutes % 60}m`
  return `${minutes}m`
}

function shortCloseLabel(instant: string, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).formatToParts(new Date(instant))
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ""
  const weekday = part("weekday")
  const hour = part("hour")
  const minute = part("minute")
  const period = part("dayPeriod").toLowerCase()
  const time = minute === "00" ? `${hour}${period}` : `${hour}:${minute}${period}`
  return `${weekday} ${time}`
}

/** When the open Week's Lineup and Predictions close, with a compact single-line countdown. */
export function CloseTime({ lockAt, timeZone }: { lockAt: string; timeZone: string }) {
  // The countdown waits for the browser, so the server's clock can't cause a hydration mismatch.
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 15_000)
    return () => clearInterval(timer)
  }, [])

  const fullLabel = instantLabel(lockAt, timeZone)
  const shortLabel = shortCloseLabel(lockAt, timeZone)
  const msLeft = now !== null ? new Date(lockAt).getTime() - now : null
  const isClosed = msLeft !== null && msLeft <= 0

  return (
    <p
      title={`Picks close ${fullLabel}`}
      className={`flex items-center gap-1.5 text-sm text-muted-foreground tabular-nums${isClosed ? "" : " whitespace-nowrap"}`}
    >
      <Clock aria-hidden className="size-3.5 shrink-0 text-foreground" />
      {msLeft === null ? (
        <span>
          Closes <span className="font-medium text-foreground">{shortLabel}</span>
        </span>
      ) : isClosed ? (
        <span className="font-semibold text-foreground">{timeLeft(msLeft)}</span>
      ) : (
        <>
          <span>
            Closes <span className="font-medium text-foreground">{shortLabel}</span>
          </span>
          <span aria-hidden>·</span>
          <span className="font-semibold text-foreground">{timeLeft(msLeft)}</span>
        </>
      )}
    </p>
  )
}
