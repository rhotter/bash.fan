import { NextRequest } from "next/server"
import {
  ALLOWED_QUERY_PARAMS,
  THIRDBASE_RAW_PREFIX,
} from "@/lib/thirdbase-constants"
import { getThirdBaseExternalLink } from "@/lib/thirdbase-manifest"
import { getThirdBaseArchive, type ZipEntryMeta } from "@/lib/thirdbase-zip"

export const runtime = "nodejs"

const DIRECTORY_INDEX_MAP: Readonly<Record<string, string>> = {
  bash: "bash/index.html",
  "bash/jw": "bash/jw/index.html",
  "bash/fb": "bash/fb/index.html",
}

const MIME_MAP: Readonly<Record<string, { contentType: string; isHtml?: boolean; isDownload?: boolean }>> = {
  ".html": { contentType: "text/html; charset=utf-8", isHtml: true },
  ".htm": { contentType: "text/html; charset=utf-8", isHtml: true },
  ".asp": { contentType: "text/html; charset=utf-8", isHtml: true },
  ".gif": { contentType: "image/gif" },
  ".jpg": { contentType: "image/jpeg" },
  ".jpeg": { contentType: "image/jpeg" },
  ".png": { contentType: "image/png" },
  ".ico": { contentType: "image/x-icon" },
  ".svg": { contentType: "image/svg+xml; charset=utf-8" },
  ".txt": { contentType: "text/plain; charset=utf-8" },
  ".xml": { contentType: "application/xml; charset=utf-8" },
  ".xlt": { contentType: "application/vnd.ms-excel", isDownload: true },
  ".docx": {
    contentType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    isDownload: true,
  },
}

const ROBOTS_HEADER = "noindex, nofollow, noarchive, nosnippet"
const OK_CACHE_CONTROL = "public, max-age=3600, stale-while-revalidate=86400"
const OK_VERCEL_CDN_CACHE = "public, s-maxage=31536000"
const NOT_FOUND_CACHE_CONTROL = "public, max-age=60"
const NOT_FOUND_VERCEL_CDN_CACHE = "public, s-maxage=300"

/** Deterministic canonical parameter ordering per query-keyed legacy page. */
const QUERY_PARAM_ORDER = ["GID", "PID", "show5", "LB", "Week", "Entry", "id"] as const

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function buildHtmlCsp(allowLiveScheduleForm: boolean): string {
  // CSP3 requires a full origin or 'self' in form-action (path-only sources are rejected by browsers).
  // Restricting to 'self' ONLY on liveschedule.asp (which has script-src 'none' and a single static GET form)
  // keeps edge CDN responses host-agnostic across localhost, preview, and production while keeping all other pages at 'none'.
  const formAction = allowLiveScheduleForm ? "'self'" : "'none'"
  return [
    "default-src 'none'",
    "script-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "img-src 'self' data:",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "media-src 'self'",
    "frame-src 'self'",
    "frame-ancestors 'self'",
    `form-action ${formAction}`,
  ].join("; ")
}

function buildHtmlHeaders(status: 200 | 404, allowLiveScheduleForm: boolean): Headers {
  const headers = new Headers()
  headers.set("Content-Type", "text/html; charset=utf-8")
  headers.set("Content-Security-Policy", buildHtmlCsp(allowLiveScheduleForm))
  headers.set("X-Content-Type-Options", "nosniff")
  headers.set("X-Frame-Options", "SAMEORIGIN")
  headers.set("Referrer-Policy", "no-referrer")
  headers.set("Cross-Origin-Resource-Policy", "same-origin")
  headers.set("Permissions-Policy", "camera=(), geolocation=(), microphone=()")
  headers.set("X-Robots-Tag", ROBOTS_HEADER)
  if (status === 200) {
    headers.set("Cache-Control", OK_CACHE_CONTROL)
    headers.set("Vercel-CDN-Cache-Control", OK_VERCEL_CDN_CACHE)
  } else {
    headers.set("Cache-Control", NOT_FOUND_CACHE_CONTROL)
    headers.set("Vercel-CDN-Cache-Control", NOT_FOUND_VERCEL_CDN_CACHE)
  }
  return headers
}

function renderNotFoundTombstone(requestedPath: string): Response {
  const safePath = escapeHtml(requestedPath)
  const html = `<HTML>
<HEAD>
<meta charset="utf-8">
<style>
  body { background: #ffffff; color: #111111; font-family: Arial, Helvetica, sans-serif; margin: 24px; }
  .box { max-width: 560px; margin: 40px auto; border: 2px solid #888888; background: #f8f8f8; padding: 20px; text-align: center; }
  h1 { font-size: 18px; color: #000099; margin: 0 0 10px; }
  p { font-size: 13px; line-height: 1.5; margin: 8px 0; }
  code { background: #eeeeee; padding: 2px 5px; font-size: 12px; }
  a { color: #cc0000; font-weight: bold; }
</style>
<TITLE>Not Captured — 1990s BASH 3rd Base Archive</TITLE>
</HEAD>
<BODY>
<div class="box">
  <h1>Page Not Captured in the 3rd Base Archive</h1>
  <p>The legacy path <code>${safePath}</code> was not present when the original 3rd Base site was archived (or was already missing from the live 1990s site).</p>
  <p style="margin-top: 16px;">
    <a href="${THIRDBASE_RAW_PREFIX}/bash/jw/index.html">1999 BASH Home</a>
    &nbsp;|&nbsp;
    <a href="${THIRDBASE_RAW_PREFIX}/bash/index.html">90s Stats Hub</a>
    &nbsp;|&nbsp;
    <a href="${THIRDBASE_RAW_PREFIX}/bash/liveschedule.asp">1992&ndash;2000 Schedule</a>
  </p>
</div>
</BODY>
</HTML>
`
  return new Response(html, {
    status: 404,
    headers: buildHtmlHeaders(404, false),
  })
}

function renderExternalInterstitial(id: string | null): Response {
  const link = getThirdBaseExternalLink(id)
  if (!link) {
    return renderNotFoundTombstone(`_external?id=${id ?? ""}`)
  }

  const safeUrl = escapeHtml(link.url)
  const safeWayback = escapeHtml(link.waybackUrl)
  const safeHost = escapeHtml(link.hostname)

  const html = `<HTML>
<HEAD>
<meta charset="utf-8">
<style>
  body { background: #ffffff; color: #111111; font-family: Arial, Helvetica, sans-serif; margin: 24px; }
  .box { max-width: 600px; margin: 40px auto; border: 2px solid #888888; background: #f8f8f8; padding: 20px; }
  h1 { font-size: 18px; color: #000099; margin: 0 0 10px; }
  p { font-size: 13px; line-height: 1.5; margin: 8px 0; }
  .url { background: #eeeeee; border: 1px solid #cccccc; padding: 8px; font-family: monospace; font-size: 12px; word-break: break-all; }
  a { color: #cc0000; font-weight: bold; }
</style>
<TITLE>External 1990s Link — 3rd Base Archive</TITLE>
</HEAD>
<BODY data-thirdbase-external-id="${escapeHtml(link.id)}" data-original-url="${safeUrl}" data-wayback-url="${safeWayback}">
<div class="box">
  <h1>External 1990s Link (${safeHost})</h1>
  <p>This link points outside the BASH 3rd Base archive. Many 1990s domains have since expired or been repurposed by third parties, so direct navigation is blocked inside the archive frame.</p>
  <p><strong>Original 1999 URL:</strong></p>
  <div class="url">${safeUrl}</div>
  <p style="margin-top: 12px;"><strong>1999 Wayback Machine Lookup:</strong></p>
  <div class="url">${safeWayback}</div>
  <p style="margin-top: 16px;">
    <a href="${THIRDBASE_RAW_PREFIX}/bash/jw/index.html">Return to 1999 BASH Home</a>
    &nbsp;|&nbsp;
    <a href="${THIRDBASE_RAW_PREFIX}/bash/index.html">90s Stats Hub</a>
  </p>
</div>
</BODY>
</HTML>
`
  return new Response(html, {
    status: 200,
    headers: buildHtmlHeaders(200, false),
  })
}

function redirect308(location: string): Response {
  const headers = new Headers()
  headers.set("Location", location)
  headers.set("X-Robots-Tag", ROBOTS_HEADER)
  headers.set("Cache-Control", OK_CACHE_CONTROL)
  headers.set("Vercel-CDN-Cache-Control", OK_VERCEL_CDN_CACHE)
  headers.set("Referrer-Policy", "no-referrer")
  return new Response(null, { status: 308, headers })
}

function encodeArchiveEntryUrl(entryName: string): string {
  const qIdx = entryName.indexOf("?")
  const pathPart = qIdx >= 0 ? entryName.slice(0, qIdx) : entryName
  const queryPart = qIdx >= 0 ? entryName.slice(qIdx) : ""
  const encodedPath = pathPart
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/")
  return `${THIRDBASE_RAW_PREFIX}/${encodedPath}${queryPart}`
}

function getExtension(entryName: string): string {
  const base = entryName.split("?")[0] ?? ""
  const dotIdx = base.lastIndexOf(".")
  return dotIdx >= 0 ? base.slice(dotIdx).toLowerCase() : ""
}

function sanitizeAttachmentFilename(entryName: string): string {
  const base = (entryName.split("?")[0] ?? "").split("/").pop() ?? "download"
  return base.replace(/["\\\r\n]/g, "_")
}

function parseWhitelistedQuery(searchParams: URLSearchParams): {
  canonicalQuery: string
  hadNonCanonicalQuery: boolean
  params: Record<string, string>
} {
  const collected: Record<string, string> = {}
  let hadUnknownOrMisCased = false

  for (const [rawKey, rawVal] of searchParams.entries()) {
    const canonicalKey = ALLOWED_QUERY_PARAMS[rawKey.toLowerCase()]
    if (!canonicalKey) {
      hadUnknownOrMisCased = true
      continue
    }
    if (rawKey !== canonicalKey) {
      hadUnknownOrMisCased = true
    }
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(rawVal)) {
      hadUnknownOrMisCased = true
      continue
    }
    collected[canonicalKey] = rawVal
  }

  const ordered = new URLSearchParams()
  for (const key of QUERY_PARAM_ORDER) {
    if (Object.prototype.hasOwnProperty.call(collected, key)) {
      ordered.set(key, collected[key])
    }
  }

  const canonicalQuery = ordered.toString()
  const rawQuery = searchParams.toString()
  const hadNonCanonicalQuery = hadUnknownOrMisCased || rawQuery !== canonicalQuery

  return { canonicalQuery, hadNonCanonicalQuery, params: collected }
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ path?: string[] }> },
): Promise<Response> {
  const { path: rawSegments } = await context.params
  const segments = rawSegments ?? []

  // Root `/3rdbase/raw` or `/3rdbase/raw/` -> default 1999 Home
  if (segments.length === 0) {
    return redirect308(`${THIRDBASE_RAW_PREFIX}/bash/jw/index.html`)
  }

  // Reject traversal or control characters early
  for (const seg of segments) {
    if (seg === ".." || seg === "." || seg.includes("\\") || hasControlChars(seg)) {
      return renderNotFoundTombstone(segments.join("/"))
    }
  }

  const joinedPath = segments.join("/")
  const lowerPath = joinedPath.toLowerCase()

  // Never expose internal `_meta/*` files
  if (lowerPath.startsWith("_meta")) {
    return renderNotFoundTombstone(joinedPath)
  }

  // Allowlisted external-link interstitial route
  if (lowerPath === "_external") {
    return renderExternalInterstitial(request.nextUrl.searchParams.get("id"))
  }

  // Directory root handling: always 308 to explicit `index.html` (no trailing slash,
  // avoiding infinite redirect loop with Next.js default `trailingSlash: false`, while
  // canonicalizing uppercase directory paths and stray query params in a single hop).
  const dirIndex = DIRECTORY_INDEX_MAP[lowerPath]
  if (dirIndex) {
    return redirect308(`${THIRDBASE_RAW_PREFIX}/${dirIndex}`)
  }

  // Fantasy BASH `default.asp?LB=0` -> canonical `index.html` (YTD Totals)
  const rawPathname = request.nextUrl.pathname
  const { canonicalQuery, hadNonCanonicalQuery, params } = parseWhitelistedQuery(
    request.nextUrl.searchParams,
  )
  if (lowerPath === "bash/fb/default.asp" && params.LB === "0") {
    return redirect308(`${THIRDBASE_RAW_PREFIX}/bash/fb/index.html`)
  }

  const archive = getThirdBaseArchive()

  // Resolve lookup key (exact path + canonical query)
  const fullLookupKey = canonicalQuery ? `${joinedPath}?${canonicalQuery}` : joinedPath
  const meta: ZipEntryMeta | undefined = archive.getMeta(fullLookupKey)

  if (!meta) {
    return renderNotFoundTombstone(fullLookupKey)
  }

  // Enforce MIME allowlist before redirecting or serving
  const ext = getExtension(meta.name)
  const mime = MIME_MAP[ext]
  if (!mime) {
    return renderNotFoundTombstone(fullLookupKey)
  }

  // Canonical 308 redirect if path casing or query parameters were non-canonical
  const canonicalUrl = encodeArchiveEntryUrl(meta.name)
  const incomingNormalized = `${rawPathname}${request.nextUrl.search}`
  if (hadNonCanonicalQuery || incomingNormalized !== canonicalUrl) {
    return redirect308(canonicalUrl)
  }

  const body = archive.readEntry(meta.key)
  if (!body) {
    return renderNotFoundTombstone(fullLookupKey)
  }

  if (mime.isHtml) {
    const isLiveSchedule = meta.key.split("?")[0] === "bash/liveschedule.asp"
    return new Response(new Uint8Array(body), {
      status: 200,
      headers: buildHtmlHeaders(200, isLiveSchedule),
    })
  }

  const headers = new Headers()
  headers.set("Content-Type", mime.contentType)
  headers.set("X-Content-Type-Options", "nosniff")
  headers.set("Referrer-Policy", "no-referrer")
  headers.set("Cross-Origin-Resource-Policy", "same-origin")
  headers.set("X-Robots-Tag", ROBOTS_HEADER)
  headers.set("Cache-Control", OK_CACHE_CONTROL)
  headers.set("Vercel-CDN-Cache-Control", OK_VERCEL_CDN_CACHE)

  if (mime.isDownload) {
    const filename = sanitizeAttachmentFilename(meta.name)
    headers.set("Content-Disposition", `attachment; filename="${filename}"`)
    headers.set("Content-Security-Policy", "default-src 'none'; sandbox")
  } else if (ext === ".svg" || ext === ".xml" || ext === ".txt") {
    headers.set("Content-Security-Policy", "default-src 'none'; sandbox")
  }

  return new Response(new Uint8Array(body), {
    status: 200,
    headers,
  })
}
