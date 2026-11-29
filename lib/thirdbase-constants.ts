export const THIRDBASE_RAW_PREFIX = "/3rdbase/raw"
export const THIRDBASE_DEFAULT_PATH = "bash/jw/index.html"

export interface ThirdBaseNavItem {
  id: string
  label: string
  path: string
  download?: boolean
}

export const THIRDBASE_EXHIBITS: readonly ThirdBaseNavItem[] = [
  { id: "home", label: "1999 Home", path: "bash/jw/index.html" },
  { id: "legends", label: "Legends", path: "bash/jw/bashlgnd.html" },
  { id: "champions", label: "Champions", path: "bash/jw/bashchmp.html" },
  { id: "stats", label: "90s Stats", path: "bash/index.html" },
  { id: "fantasy", label: "Fantasy BASH", path: "bash/fb/index.html" },
  { id: "msgboard", label: "Msg Board", path: "bash/jw/mb.asp" },
] as const

export const THIRDBASE_EXTRAS: readonly ThirdBaseNavItem[] = [
  { id: "clarke", label: "Clarke's Remarks", path: "bash/jw/clarke.html" },
  { id: "cheatsheet", label: "Ref Cheat Sheet", path: "bash/jw/cheatsheet.htm" },
  { id: "reftest", label: "Ref Test", path: "bash/jw/reftest.htm" },
  { id: "reftest-answers", label: "Ref Test Answers", path: "bash/jw/reftestanswers.htm" },
  { id: "penalty-chart", label: "Penalty Chart", path: "bash/jw/penaltyChart.htm" },
  { id: "rulebook-html", label: "Original Rulebook (HTML)", path: "bash/jw/bash rulebook.htm" },
  { id: "msgboard-2016", label: "2016 Msg Board Archive", path: "bash/jw/mb-a.asp" },
  { id: "rulebook-2014", label: "2014 Rulebook (.docx)", path: "bash/jw/BASH Rulebook 2014.docx", download: true },
  { id: "hwatts-scoring", label: "Scoring Template (.xlt)", path: "bash/jw/hwatts10Scoring.xlt", download: true },
  { id: "hwatts-standings", label: "Standings Template (.xlt)", path: "bash/jw/hwatts10Standings.xlt", download: true },
  { id: "hwatts-legacy", label: "Legacy Stats Workbook (.xlt)", path: "bash/jw/hwatts.xlt", download: true },
] as const

export interface LiveScheduleOption {
  value: string
  label: string
  shortLabel: string
  season: string
  isPlayoffs: boolean
}

export const LIVESCHEDULE_OPTIONS: readonly LiveScheduleOption[] = [
  { value: "16", label: "1999-2000 - Regular Season", shortLabel: "99-00", season: "1999-2000", isPlayoffs: false },
  { value: "3", label: "1998-1999 - Regular Season", shortLabel: "98-99", season: "1998-1999", isPlayoffs: false },
  { value: "2", label: "1997-1998 - Regular Season", shortLabel: "97-98", season: "1997-1998", isPlayoffs: false },
  { value: "1", label: "1996-1997 - Regular Season", shortLabel: "96-97", season: "1996-1997", isPlayoffs: false },
  { value: "5", label: "1995-1996 - Regular Season", shortLabel: "95-96", season: "1995-1996", isPlayoffs: false },
  { value: "6", label: "1994-1995 - Regular Season", shortLabel: "94-95", season: "1994-1995", isPlayoffs: false },
  { value: "7", label: "1993-1994 - Regular Season", shortLabel: "93-94", season: "1993-1994", isPlayoffs: false },
  { value: "8", label: "1992-1993 - Regular Season", shortLabel: "92-93", season: "1992-1993", isPlayoffs: false },
  { value: "9", label: "1991-1992 - Regular Season", shortLabel: "91-92", season: "1991-1992", isPlayoffs: false },
  { value: "15", label: "1998-1999 - Playoffs", shortLabel: "98-99 PO", season: "1998-1999", isPlayoffs: true },
  { value: "10", label: "1996-1997 - Playoffs", shortLabel: "96-97 PO", season: "1996-1997", isPlayoffs: true },
  { value: "11", label: "1995-1996 - Playoffs", shortLabel: "95-96 PO", season: "1995-1996", isPlayoffs: true },
  { value: "12", label: "1994-1995 - Playoffs", shortLabel: "94-95 PO", season: "1994-1995", isPlayoffs: true },
  { value: "13", label: "1993-1994 - Playoffs", shortLabel: "93-94 PO", season: "1993-1994", isPlayoffs: true },
  { value: "14", label: "1992-1993 - Playoffs", shortLabel: "92-93 PO", season: "1992-1993", isPlayoffs: true },
] as const

const ARCHIVED_RULEBOOK_PATHS = new Set([
  "bash/jw/rules.asp",
  "bash/jw/cheatsheet.htm",
  "bash/jw/penaltychart.htm",
  "bash/jw/bash rulebook.htm",
  "bash/jw/bash rulebook.txt",
  "bash/jw/reftest.htm",
  "bash/jw/reftestanswers.htm",
])

/** Whitelisted query parameter names in canonical casing. */
export const ALLOWED_QUERY_PARAMS: Readonly<Record<string, string>> = {
  gid: "GID",
  pid: "PID",
  show5: "show5",
  lb: "LB",
  week: "Week",
  entry: "Entry",
  id: "id",
}

export function isArchivedRulebookPath(archivePath: string): boolean {
  const withoutHash = archivePath.split("#")[0] ?? ""
  const withoutQuery = withoutHash.split("?")[0] ?? ""
  const normalized = withoutQuery.replace(/^\/+/, "").toLowerCase()
  return ARCHIVED_RULEBOOK_PATHS.has(normalized)
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

/**
 * Validate a `?p=` deep-link parameter so only safe archive paths under `bash/`
 * can be loaded into the `/3rdbase` iframe. Rejects traversal (`..`), protocol
 * schemes, protocol-relative URLs, backslashes, and control characters.
 */
export function sanitizeArchiveDeepLink(raw: string | null | undefined): string {
  if (!raw || typeof raw !== "string") return THIRDBASE_DEFAULT_PATH
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > 512) return THIRDBASE_DEFAULT_PATH

  // Reject control chars, backslashes, protocol schemes, or protocol-relative URLs
  if (hasControlChars(trimmed) || trimmed.includes("\\")) return THIRDBASE_DEFAULT_PATH
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return THIRDBASE_DEFAULT_PATH
  if (trimmed.startsWith("//")) return THIRDBASE_DEFAULT_PATH

  // Strip optional leading `/3rdbase/raw/` or leading `/`
  let candidate = trimmed
  if (candidate.toLowerCase().startsWith(`${THIRDBASE_RAW_PREFIX}/`)) {
    candidate = candidate.slice(THIRDBASE_RAW_PREFIX.length + 1)
  } else {
    candidate = candidate.replace(/^\/+/, "")
  }

  // Split optional hash & query
  const hashIdx = candidate.indexOf("#")
  const beforeHash = hashIdx >= 0 ? candidate.slice(0, hashIdx) : candidate
  const rawHash = hashIdx >= 0 ? candidate.slice(hashIdx + 1) : ""

  const qIdx = beforeHash.indexOf("?")
  const rawPath = qIdx >= 0 ? beforeHash.slice(0, qIdx) : beforeHash
  const rawQuery = qIdx >= 0 ? beforeHash.slice(qIdx + 1) : ""

  let decodedPath: string
  try {
    decodedPath = decodeURIComponent(rawPath)
  } catch {
    return THIRDBASE_DEFAULT_PATH
  }

  // Reject traversal or non-bash root
  const segments = decodedPath.split("/")
  if (
    segments.some((seg) => seg === ".." || seg === "." || seg.includes("\\") || hasControlChars(seg))
  ) {
    return THIRDBASE_DEFAULT_PATH
  }

  const normalizedPath = segments.filter((s, idx) => s.length > 0 || idx === segments.length - 1).join("/")
  if (!normalizedPath.toLowerCase().startsWith("bash/") && normalizedPath.toLowerCase() !== "bash") {
    return THIRDBASE_DEFAULT_PATH
  }

  // Filter query params to whitelisted keys only
  let cleanQuery = ""
  if (rawQuery) {
    const inParams = new URLSearchParams(rawQuery)
    const outParams = new URLSearchParams()
    for (const [k, v] of inParams.entries()) {
      const canonical = ALLOWED_QUERY_PARAMS[k.toLowerCase()]
      if (canonical && /^[A-Za-z0-9_-]{1,64}$/.test(v)) {
        outParams.set(canonical, v)
      }
    }
    cleanQuery = outParams.toString()
  }

  const safeHash = rawHash && /^[A-Za-z0-9_:./%\u2019'-]{1,128}$/.test(rawHash) ? `#${rawHash}` : ""
  const resolvedPath =
    normalizedPath.toLowerCase() === "bash" || normalizedPath.endsWith("/")
      ? `${normalizedPath.replace(/\/+$/, "")}/index.html`
      : normalizedPath

  return `${resolvedPath}${cleanQuery ? `?${cleanQuery}` : ""}${safeHash}`
}

/**
 * Encode an internal archive path (e.g., `bash/jw/bash rulebook.htm` or
 * `bash/GameStats.asp?GID=100`) to its `/3rdbase/raw/...` iframe URL.
 */
export function toRawArchiveUrl(archivePath: string): string {
  const safe = sanitizeArchiveDeepLink(archivePath)
  const hashIdx = safe.indexOf("#")
  const beforeHash = hashIdx >= 0 ? safe.slice(0, hashIdx) : safe
  const hash = hashIdx >= 0 ? safe.slice(hashIdx) : ""

  const qIdx = beforeHash.indexOf("?")
  const pathPart = qIdx >= 0 ? beforeHash.slice(0, qIdx) : beforeHash
  const queryPart = qIdx >= 0 ? beforeHash.slice(qIdx) : ""

  const encodedPath = pathPart
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/")

  return `${THIRDBASE_RAW_PREFIX}/${encodedPath}${queryPart}${hash}`
}

/**
 * Convert an iframe pathname + search (under `/3rdbase/raw/...`) back to a
 * clean internal archive path (e.g., `bash/GameStats.asp?GID=100`).
 */
export function fromRawArchiveUrl(pathname: string, search: string = "", hash: string = ""): string | null {
  const prefix = `${THIRDBASE_RAW_PREFIX}/`
  if (!pathname.toLowerCase().startsWith(prefix)) return null

  const rest = pathname.slice(prefix.length)
  if (rest.toLowerCase().startsWith("_external")) return null

  let decoded: string
  try {
    decoded = rest
      .split("/")
      .map((seg) => decodeURIComponent(seg))
      .join("/")
  } catch {
    return null
  }

  const cleanSearch = search.startsWith("?") ? search : search ? `?${search}` : ""
  const cleanHash = hash.startsWith("#") ? hash : hash ? `#${hash}` : ""
  return sanitizeArchiveDeepLink(`${decoded}${cleanSearch}${cleanHash}`)
}

export function formatLegacyDisplayUrl(archivePath: string): string {
  const safe = sanitizeArchiveDeepLink(archivePath)
  return `www.3rdbase.com/${safe}`
}
