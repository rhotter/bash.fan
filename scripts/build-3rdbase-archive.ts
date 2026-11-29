#!/usr/bin/env tsx
/**
 * Deterministic preprocessing pipeline for the 1990s 3rd Base BASH archive.
 *
 * Reads Kevin Aylesworth's `www.3rdbase.com.zip`, vendors the 8 verified
 * Wayback Machine images, transcodes Windows-1252 -> UTF-8, restores & flags
 * Steve Paltiel's 1998-99 commented headlines on `bash/index.html`, generates
 * all 14 Regular Season + Playoff schedules for `liveschedule.asp`, disables
 * non-working ASP forms, rewrites outbound links to allowlisted `_external`
 * interstitials, silently scrubs all PII (emails, IPv4s, DOCX author metadata),
 * runs a strict validation gate, and emits:
 *   - `data/3rdbase-archive.zip`
 *   - `lib/thirdbase-manifest.ts`
 *
 * Usage:
 *   npx tsx scripts/build-3rdbase-archive.ts
 *   npx tsx scripts/build-3rdbase-archive.ts --input /path/to/www.3rdbase.com.zip
 */
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import {
  LIVESCHEDULE_OPTIONS,
  THIRDBASE_RAW_PREFIX,
  type LiveScheduleOption,
} from "../lib/thirdbase-constants"
import { buildZipBuffer, parseZipBuffer, type ZipWriteEntry } from "../lib/thirdbase-zip"

const DEFAULT_SOURCE_ZIP = "/Users/christorres/Desktop/bash-scraper/www.3rdbase.com.zip"
const WAYBACK_CACHE_DIR = "/tmp/3rdbase-wayback-cache"
const OUTPUT_ZIP_PATH = path.resolve(process.cwd(), "data/3rdbase-archive.zip")
const OUTPUT_MANIFEST_PATH = path.resolve(process.cwd(), "lib/thirdbase-manifest.ts")

interface WaybackAsset {
  archivePath: string
  waybackUrl: string
  expectedKind: "gif" | "jpeg"
}

const WAYBACK_ASSETS: readonly WaybackAsset[] = [
  {
    archivePath: "bash/images/ice.gif",
    waybackUrl: "https://web.archive.org/web/20110906131627id_/http://www.3rdbase.com/bash/images/ice.gif",
    expectedKind: "gif",
  },
  {
    archivePath: "bash/images/bashlogomedium.gif",
    waybackUrl: "https://web.archive.org/web/20020330180157id_/http://3rdbase.com:80/bash/images/bashlogomedium.gif",
    expectedKind: "gif",
  },
  {
    archivePath: "bash/images/animgoallight.gif",
    waybackUrl: "https://web.archive.org/web/20020330175800id_/http://3rdbase.com:80/bash/images/animgoallight.gif",
    expectedKind: "gif",
  },
  {
    archivePath: "bash/images/animpuckinnet.gif",
    waybackUrl: "https://web.archive.org/web/20021005073031id_/http://3rdbase.com:80/bash/images/animpuckinnet.gif",
    expectedKind: "gif",
  },
  {
    archivePath: "bash/images/youtube.gif",
    waybackUrl: "https://web.archive.org/web/20110707063701id_/http://www.3rdbase.com/bash/images/youtube.gif",
    expectedKind: "gif",
  },
  {
    archivePath: "bash/images/pretending.jpg",
    waybackUrl: "https://web.archive.org/web/20110707063652id_/http://www.3rdbase.com/bash/images/pretending.jpg",
    expectedKind: "jpeg",
  },
  {
    archivePath: "bash/images/cluepon.jpg",
    waybackUrl: "https://web.archive.org/web/20110707064020id_/http://www.3rdbase.com/bash/images/cluepon.jpg",
    expectedKind: "jpeg",
  },
  {
    archivePath: "bash/jw/images/skatebowl_smalllogo.jpg",
    waybackUrl: "https://web.archive.org/web/20050204222155id_/http://www.skatebowl.com:80/smalllogo.jpg",
    expectedKind: "jpeg",
  },
]

/** Exact playoff start dates (inclusive) verified against GameStats & WhoIs logs. */
const PLAYOFF_START_DATES: Readonly<Record<string, string>> = {
  "1992-1993": "1993-03-27",
  "1993-1994": "1994-03-26",
  "1994-1995": "1995-03-11",
  "1995-1996": "1996-03-09",
  "1996-1997": "1997-03-08",
  "1998-1999": "1999-03-13",
}

const FROZEN_STAT_PAGES = new Set([
  "bash/liveteamstats.asp",
  "bash/customstats.asp",
  "bash/customstatscumulative.asp",
  "bash/customgoalstats.asp",
  "bash/customgoalstatscumulative.asp",
  "bash/liveroster.asp",
])

const PHOTO_NOT_ARCHIVED_SVG = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="110" height="126" viewBox="0 0 110 126" role="img" aria-label="Photo not archived">
  <rect x="1" y="1" width="108" height="124" fill="#eeeeee" stroke="#888888" stroke-width="2"/>
  <rect x="6" y="6" width="98" height="114" fill="none" stroke="#cccccc" stroke-width="1" stroke-dasharray="3 2"/>
  <circle cx="55" cy="44" r="16" fill="#cccccc"/>
  <path d="M28 84 C28 68, 82 68, 82 84" fill="#cccccc"/>
  <text x="55" y="102" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="10" font-weight="bold" fill="#555555">Photo Not</text>
  <text x="55" y="114" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="10" fill="#666666">Archived</text>
</svg>`,
  "utf8",
)

const EXTERNAL_IMG_ARCHIVED_SVG = Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="44" viewBox="0 0 220 44" role="img" aria-label="External image not archived">
  <rect x="1" y="1" width="218" height="42" fill="#f4f4f4" stroke="#999999" stroke-width="1"/>
  <text x="110" y="19" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="11" font-weight="bold" fill="#444444">[External Image Not Archived]</text>
  <text x="110" y="33" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="9" fill="#666666">Hotlink removed for offline archive safety</text>
</svg>`,
  "utf8",
)

export interface ExternalLinkRecord {
  id: string
  url: string
  waybackUrl: string
  hostname: string
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

function hasValidImageMagic(buf: Buffer, expectedKind: "gif" | "jpeg"): boolean {
  if (expectedKind === "gif") {
    const hdr = buf.subarray(0, 6).toString("ascii")
    return hdr === "GIF87a" || hdr === "GIF89a"
  }
  return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff
}

async function fetchWaybackAsset(asset: WaybackAsset): Promise<Buffer> {
  fs.mkdirSync(WAYBACK_CACHE_DIR, { recursive: true })
  const cacheName = asset.archivePath.replace(/[^a-zA-Z0-9._-]/g, "_")
  const cachePath = path.join(WAYBACK_CACHE_DIR, cacheName)

  if (fs.existsSync(cachePath)) {
    const cached = fs.readFileSync(cachePath)
    if (hasValidImageMagic(cached, asset.expectedKind)) {
      return cached
    }
  }

  for (let attempt = 1; attempt <= 4; attempt++) {
    const res = await fetch(asset.waybackUrl, {
      headers: { "User-Agent": "BASH-3rdBase-Archive-Prep/1.0 (+https://bayareastreethockey.com)" },
    })
    if (res.status === 429 || res.status >= 500) {
      const waitMs = 2500 * attempt
      console.warn(`  [retry ${attempt}] HTTP ${res.status} for ${asset.archivePath}, waiting ${waitMs}ms...`)
      await sleep(waitMs)
      continue
    }
    if (!res.ok) {
      throw new Error(`Failed to fetch Wayback asset ${asset.archivePath}: HTTP ${res.status}`)
    }
    const buf = Buffer.from(await res.arrayBuffer())
    if (!hasValidImageMagic(buf, asset.expectedKind)) {
      throw new Error(
        `Invalid ${asset.expectedKind} magic header for ${asset.archivePath} (${buf.length} bytes)`,
      )
    }
    fs.writeFileSync(cachePath, buf)
    // Respect Wayback rate limits (>= 1.6s spacing between live requests)
    await sleep(1600)
    return buf
  }

  throw new Error(`Exhausted retries fetching Wayback asset ${asset.archivePath}`)
}

// Exact WHATWG Windows-1252 mapping for bytes 0x80..0x9F (avoids Node small-ICU latin1 fallback)
const CP1252_80_9F: readonly number[] = [
  0x20ac, 0x0081, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021,
  0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x008d, 0x017d, 0x008f,
  0x0090, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x009d, 0x017e, 0x0178,
]

function decodeWindows1252(raw: Buffer): string {
  const chars: string[] = new Array(raw.length)
  for (let i = 0; i < raw.length; i++) {
    const b = raw[i]
    if (b >= 0x80 && b <= 0x9f) {
      chars[i] = String.fromCharCode(CP1252_80_9F[b - 0x80])
    } else {
      chars[i] = String.fromCharCode(b)
    }
  }
  return chars.join("")
}

function decodeArchiveText(raw: Buffer): string {
  // Prefer strict UTF-8 when valid; fall back to exact WHATWG Windows-1252
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(raw)
  } catch {
    return decodeWindows1252(raw)
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function registerExternalLink(
  rawUrl: string,
  externalMap: Map<string, ExternalLinkRecord>,
): ExternalLinkRecord | null {
  let cleaned = rawUrl.trim()
  if (!cleaned) return null
  // Handle malformed legacy URLs like "http://The Twitters"
  let parsed: URL
  try {
    parsed = new URL(cleaned)
  } catch {
    return null
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null
  if (!parsed.hostname || !parsed.hostname.includes(".")) return null

  cleaned = parsed.href
  const id = crypto.createHash("sha256").update(cleaned).digest("hex").slice(0, 10)
  const existing = externalMap.get(id)
  if (existing) return existing

  const record: ExternalLinkRecord = {
    id,
    url: cleaned,
    waybackUrl: `https://web.archive.org/web/1999/${cleaned}`,
    hostname: parsed.hostname.toLowerCase(),
  }
  externalMap.set(id, record)
  return record
}

function stripSecurityHazards(html: string): string {
  let out = html
  // Remove <script>...</script> blocks and stray opening/closing script tags
  out = out.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
  out = out.replace(/<\/?script\b[^>]*>/gi, "")
  // Remove <object>, <embed>, <applet>
  out = out.replace(/<object\b[^>]*>[\s\S]*?<\/object\s*>/gi, "")
  out = out.replace(/<applet\b[^>]*>[\s\S]*?<\/applet\s*>/gi, "")
  out = out.replace(/<embed\b[^>]*>/gi, "")
  // Remove <meta http-equiv="refresh">
  out = out.replace(/<meta\b[^>]*http-equiv\s*=\s*["']?\s*refresh\b[^>]*>/gi, "")
  // Strip inline on*= event handler attributes inside HTML tags (double-quoted, single-quoted, unquoted)
  out = out.replace(/<([a-zA-Z][a-zA-Z0-9:-]*)\b([^>]*)>/g, (match, tagName: string, attrs: string) => {
    if (!/\bon[a-z]+\s*=/i.test(attrs)) return match
    const cleaned = attrs.replace(
      /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,
      "",
    )
    return `<${tagName}${cleaned}>`
  })
  // Neutralize javascript: URIs
  out = out.replace(/(href|src|action)\s*=\s*(?:"\s*javascript:[^"]*"|'\s*javascript:[^']*'|javascript:[^\s>]+)/gi, '$1="#"')
  return out
}

function injectHeadCharsetAndBasefont(html: string): string {
  // Detect obsolete <basefont> tags and build a minimal faithful CSS polyfill
  const styles: string[] = []
  const bfMatches = html.match(/<basefont\b[^>]*>/gi) ?? []
  for (const bf of bfMatches) {
    const face = /\bface\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(bf)
    const color = /\bcolor\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(bf)
    const size = /\bsize\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(bf)
    const rules: string[] = []
    const faceVal = face?.[1] ?? face?.[2] ?? face?.[3]
    const colorVal = color?.[1] ?? color?.[2] ?? color?.[3]
    const sizeVal = size?.[1] ?? size?.[2] ?? size?.[3]
    if (faceVal && /arial/i.test(faceVal)) {
      rules.push("font-family: Arial, Helvetica, sans-serif;")
    }
    if (colorVal && /^[a-zA-Z0-9#]+$/.test(colorVal)) {
      rules.push(`color: ${colorVal};`)
    }
    if (sizeVal === "2") {
      rules.push("font-size: 13px;")
    }
    if (rules.length > 0) {
      styles.push(`body, td, th { ${rules.join(" ")} }`)
    }
  }

  const headInject =
    `<meta charset="utf-8">` +
    (styles.length > 0 ? `<style>${styles.join(" ")}</style>` : "")

  // Remove any legacy charset meta tags (e.g., windows-1252 from Word exports) to avoid conflict
  let out = html.replace(/<meta\b[^>]*charset\s*=[^>]*>/gi, "")

  if (/<head\b[^>]*>/i.test(out)) {
    out = out.replace(/<head\b[^>]*>/i, (m) => `${m}\n${headInject}`)
  } else if (/<html\b[^>]*>/i.test(out)) {
    out = out.replace(/<html\b[^>]*>/i, (m) => `${m}\n<head>${headInject}</head>`)
  } else {
    out = `${headInject}\n${out}`
  }
  return out
}

function restoreBashIndexHeadlines(html: string): string {
  const noteLi = `			<li style="list-style:none;margin:0 0 8px -18px;padding:5px 8px;border:1px dashed #666666;background:#f4f7fb;font-size:11px;color:#333333;">
				<strong>Archival Note:</strong> The 1998&ndash;99 headlines, trades &amp; animated GIFs below were restored from Steve Paltiel&rsquo;s commented-out HTML in the 11/17/00 archive.
			</li>`

  // Uncomment the 13 classic 1998-99 headline/trade items (anchored to right column, NOT left-column 9798Reg/)
  let out = html.replace(
    /<!--li>(\s*<font color=darkred>[\s\S]*?take the 98-99 Championship[\s\S]*?)<\/li-->/i,
    `${noteLi}\n			<li>$1</li>`,
  )

  // Uncomment the animated goal light + puck-in-net badge table right below the headlines
  out = out.replace(
    /<!--table>(<tr[^>]*><td[^>]*><img[^>]*animgoallight\.gif[^>]*><br><img[^>]*animpuckinnet\.gif[^>]*><\/td><\/tr>)<\/table-->/i,
    `<table cellpadding="4" cellspacing="0" border="0" style="margin:6px 0;">$1</table>`,
  )

  // Fix typo `bgcolor990000` -> `bgcolor="#990000"` in that restored table
  out = out.replace(/<tr\s+bgcolor990000>/i, `<tr bgcolor="#990000">`)

  return out
}

function scrubPiiFromHtml(relLower: string, html: string): string {
  let out = html

  // 1. WhoIs.asp: remove the email table row cleanly (zero visible clutter)
  if (relLower.startsWith("bash/whois.asp")) {
    out = out.replace(
      /<tr\b[^>]*>\s*<td\b[^>]*>\s*<a\b[^>]*href\s*=\s*["']?\s*mailto:[^"'>]*["']?[^>]*>[\s\S]*?<\/a>\s*<\/td>\s*<\/tr>/gi,
      "",
    )
  }

  // 2. Message boards (mb.asp & mb-a.asp): strip IP: <FONT ...>x.x.x.x</FONT> cleanly
  if (relLower === "bash/jw/mb.asp" || relLower === "bash/jw/mb-a.asp") {
    out = out.replace(
      /\bIP:\s*(?:<font\b[^>]*>)?\s*\d{1,3}(?:\.\d{1,3}){3}\s*(?:<\/font>)?\s*/gi,
      "",
    )
  }

  // 3. Unwrap all remaining <a href="mailto:...">label</a> cleanly
  out = out.replace(
    /<a\b[^>]*href\s*=\s*["']?\s*mailto:[^"'>\s]*["']?[^>]*>([\s\S]*?)<\/a>/gi,
    (_m, inner: string) => {
      // If the visible link text is itself an email address, omit it silently
      if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(inner)) {
        return ""
      }
      return inner
    },
  )

  // 4. Scrub any stray bare email addresses anywhere (including HTML comments)
  out = out.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "")
  out = out.replace(/\bmailto:\s*/gi, "")

  return out
}

function disableFrozenForms(relLower: string, html: string): string {
  const isFrozenStat = FROZEN_STAT_PAGES.has(relLower)
  const isMbPost = relLower === "bash/jw/mb_post.asp"
  const isFantasyLogin =
    relLower === "bash/fb/index.html" || relLower.startsWith("bash/fb/default.asp")

  if (!isFrozenStat && !isMbPost && !isFantasyLogin) return html

  let noteText = "Archival snapshot &mdash; read-only view; form submission is offline."
  if (isFrozenStat) {
    noteText =
      "Archival snapshot &mdash; 1999&ndash;2000 default view only; interactive ASP filters are offline."
  } else if (isMbPost) {
    noteText =
      "Archival snapshot &mdash; the legacy BASH Message Board is read-only; posting is disabled."
  } else if (isFantasyLogin) {
    noteText =
      "Archival snapshot &mdash; 2000 Fantasy BASH login is offline; browse weekly leaderboards &amp; rosters freely."
  }

  const noteHtml = `<div style="margin:6px auto 10px;padding:4px 8px;max-width:560px;border:1px solid #999999;background:#f5f5f5;font-family:Arial,Helvetica,sans-serif;font-size:11px;color:#333333;">${noteText}</div>`

  let out = html

  // Neuter <form ...> action & method
  out = out.replace(/<form\b([^>]*)>/gi, (_m, attrs: string) => {
    const cleaned = attrs
      .replace(/\s+(?:action|method)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    return `<form${cleaned}>`
  })

  // Add HTML `disabled` attribute to inactive form controls
  out = out.replace(/<(select|input|textarea|button)\b([^>]*)>/gi, (match, tag: string, attrs: string) => {
    if (/\bdisabled\b/i.test(attrs)) return match
    return `<${tag}${attrs} disabled>`
  })

  if (isFantasyLogin) {
    // Place archival note directly above the Fantasy BASH table
    out = out.replace(/<form\b[^>]*>/i, (m) => `${noteHtml}\n${m}`)
  } else {
    out = out.replace(/<\/form>/i, `</form>\n${noteHtml}`)
  }

  return out
}

function rewriteLinksAndAssets(
  relLower: string,
  html: string,
  externalMap: Map<string, ExternalLinkRecord>,
): string {
  let out = html

  // 1. Replace dead/external YouTube <iframe> embeds with a tidy archival placeholder + _external link
  out = out.replace(
    /<iframe\b[^>]*src\s*=\s*["']?(https?:\/\/[^"'\s>]+)["']?[^>]*>[\s\S]*?<\/iframe>/gi,
    (_m, srcUrl: string) => {
      const watchUrl = srcUrl.replace(
        /^https?:\/\/(?:www\.)?youtube\.com\/embed\/([A-Za-z0-9_-]+)/i,
        "https://www.youtube.com/watch?v=$1",
      )
      const rec = registerExternalLink(watchUrl, externalMap)
      if (!rec) return `<div style="padding:6px;border:1px solid #999;background:#f4f4f4;font-size:11px;">[External embedded video not archived]</div>`
      return `<div style="margin:6px 0;padding:6px 10px;border:1px solid #999;background:#f4f4f4;font-family:Arial,sans-serif;font-size:12px;">[Archived External Video] <a href="${THIRDBASE_RAW_PREFIX}/_external?id=${rec.id}" data-thirdbase-external="${rec.id}">${escapeHtml(rec.url)}</a></div>`
    },
  )

  // 2. Localize YB Skatebowl logo (recovered via Wayback)
  out = out.replace(
    /https?:\/\/(?:www\.)?skatebowl\.com\/smalllogo\.jpg/gi,
    `${THIRDBASE_RAW_PREFIX}/bash/jw/images/skatebowl_smalllogo.jpg`,
  )

  // 3. Rewrite absolute 3rdbase.com/bash... URLs inside HTML attributes only (preserving visible prose)
  const normalizeBashTarget = (tail?: string): string => {
    const clean = (tail ?? "").replace(/^\/+|\/+$/g, "")
    if (!clean) return `${THIRDBASE_RAW_PREFIX}/bash/index.html`
    const lowerClean = clean.toLowerCase()
    if (lowerClean === "jw") return `${THIRDBASE_RAW_PREFIX}/bash/jw/index.html`
    if (lowerClean === "fb") return `${THIRDBASE_RAW_PREFIX}/bash/fb/index.html`
    return `${THIRDBASE_RAW_PREFIX}/bash/${clean}`
  }

  out = out.replace(
    /\b(href|src|background|action)\s*=\s*(?:"https?:\/\/(?:www\.)?3rdbase\.com\/bash(\/[^"]*)?"|'https?:\/\/(?:www\.)?3rdbase\.com\/bash(\/[^']*)?'|https?:\/\/(?:www\.)?3rdbase\.com\/bash(\/[^\s>]*)?)/gi,
    (_m, attr: string, q1?: string, q2?: string, q3?: string) => {
      return `${attr}="${normalizeBashTarget(q1 ?? q2 ?? q3)}"`
    },
  )

  // 4. Rewrite root-relative `/bash/...` in href/src/background/action
  out = out.replace(
    /\b(href|src|background|action)\s*=\s*(?:"\/bash(\/[^"]*)?"|'\/bash(\/[^']*)?'|\/bash(\/[^\s>]*)?)/gi,
    (_m, attr: string, q1?: string, q2?: string, q3?: string) => {
      return `${attr}="${normalizeBashTarget(q1 ?? q2 ?? q3)}"`
    },
  )

  // 5. Fix Fantasy BASH `default.asp?LB=0` Totals link -> `index.html` (which holds YTD Totals)
  if (relLower.startsWith("bash/fb/")) {
    out = out.replace(
      /href="\/3rdbase\/raw\/bash\/fb\/default\.asp\?LB=0"/gi,
      `href="${THIRDBASE_RAW_PREFIX}/bash/fb/index.html"`,
    )
  }

  // 6. Replace permanently unarchived Legends portraits (b_cole.jpg, p_caicco.jpg, xxx.jpg)
  out = out.replace(
    /(["'=\s])(?:images\/)?(b_cole|p_caicco|xxx)\.jpg(?=["'\s>])/gi,
    `$1${THIRDBASE_RAW_PREFIX}/bash/jw/images/photo_not_archived.svg`,
  )

  // 7. Replace any remaining external http(s):// <img> tags (e.g., dreamstime, wearysloth, pbs.twimg, youtu.be)
  out = out.replace(
    /<img\b([^>]*)src\s*=\s*(?:"(https?:\/\/[^"]+)"|'(https?:\/\/[^']+)'|(https?:\/\/[^\s>]+))([^>]*)>/gi,
    (_m, _pre: string, u1?: string, u2?: string, u3?: string) => {
      const url = u1 ?? u2 ?? u3 ?? ""
      const rec = registerExternalLink(url, externalMap)
      const imgTag = `<img src="${THIRDBASE_RAW_PREFIX}/bash/jw/images/external_img_archived.svg" alt="External image not archived" border="0" width="220" height="44">`
      if (rec) {
        return `<a href="${THIRDBASE_RAW_PREFIX}/_external?id=${rec.id}" data-thirdbase-external="${rec.id}">${imgTag}</a>`
      }
      return imgTag
    },
  )

  // 8. Rewrite external http(s):// <a href="..."> links to allowlisted `/3rdbase/raw/_external?id=<id>`
  out = out.replace(/<a\b([^>]*)>/gi, (fullTag, attrs: string) => {
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs)
    if (!hrefMatch) return fullTag
    const rawHref = (hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? "").trim()
    if (!/^https?:\/\//i.test(rawHref)) {
      // Strip target="_top" / "_blank" even on internal links so navigation stays inside the archive frame
      if (/\btarget\s*=/i.test(attrs)) {
        const cleaned = attrs.replace(/\s+target\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
        return `<a${cleaned}>`
      }
      return fullTag
    }

    const rec = registerExternalLink(rawHref, externalMap)
    if (!rec) {
      // Malformed legacy link (e.g. "http://The Twitters") -> inert span-like anchor
      return `<a href="#" title="Unparseable legacy external link">`
    }

    let updated = attrs.replace(
      /\bhref\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i,
      `href="${THIRDBASE_RAW_PREFIX}/_external?id=${rec.id}" data-thirdbase-external="${rec.id}"`,
    )
    updated = updated.replace(/\s+target\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    return `<a${updated}>`
  })

  // 9. Strip any file:/// references or external stylesheet/link URLs (Word HTML exports)
  out = out.replace(/<link\b[^>]*href\s*=\s*["']?(?:https?:|file:)[^>]*>/gi, "")

  return out
}

interface ParsedGame {
  gid: number
  season: string
  dateStr: string
  isoDate: string
  teamA: string
  scoreA: number
  teamB: string
  scoreB: number
}

function parseUsDateToIso(dateStr: string): string {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(dateStr.trim())
  if (!m) return "1900-01-01"
  const mm = m[1].padStart(2, "0")
  const dd = m[2].padStart(2, "0")
  return `${m[3]}-${mm}-${dd}`
}

function parseTeamAndScore(raw: string): { team: string; score: number } | null {
  const m = /^(.*?)\s*\((\d+)\)\s*$/.exec(raw.replace(/&nbsp;/gi, " ").trim())
  if (!m) return null
  return { team: m[1].trim(), score: Number.parseInt(m[2], 10) }
}

function formatGameCell(game: ParsedGame): string {
  const left = `${escapeHtml(game.teamA)} (${game.scoreA})`
  const right = `${escapeHtml(game.teamB)} (${game.scoreB})`
  const leftHtml = game.scoreA > game.scoreB ? `<strong>${left}</strong>` : left
  const rightHtml = game.scoreB > game.scoreA ? `<strong>${right}</strong>` : right
  return `<a href="GameStats.asp?GID=${game.gid}">${leftHtml} vs ${rightHtml}</a>`
}

function buildLiveScheduleHtml(option: LiveScheduleOption, games: ParsedGame[]): string {
  const regOptions = LIVESCHEDULE_OPTIONS.filter((o) => !o.isPlayoffs)
  const poOptions = LIVESCHEDULE_OPTIONS.filter((o) => o.isPlayoffs)

  const selectOptionsHtml = LIVESCHEDULE_OPTIONS.map((o) => {
    const sel = o.value === option.value ? " selected" : ""
    return `\t<option${sel} value="${o.value}">${escapeHtml(o.label)}</option>`
  }).join("\n")

  const renderJumpBar = (label: string, items: readonly LiveScheduleOption[]) =>
    `<strong>${label}:</strong> ` +
    items
      .map((o) =>
        o.value === option.value
          ? `<strong>${escapeHtml(o.shortLabel)}</strong>`
          : `<a href="liveschedule.asp?show5=${o.value}">${escapeHtml(o.shortLabel)}</a>`,
      )
      .join(" | ")

  // Group chronologically by date
  const byDate = new Map<string, { dateStr: string; games: ParsedGame[] }>()
  const sorted = [...games].sort((a, b) =>
    a.isoDate !== b.isoDate ? (a.isoDate < b.isoDate ? -1 : 1) : a.gid - b.gid,
  )
  for (const g of sorted) {
    const bucket = byDate.get(g.isoDate) ?? { dateStr: g.dateStr, games: [] }
    bucket.games.push(g)
    byDate.set(g.isoDate, bucket)
  }

  let tableBodyHtml: string
  if (sorted.length === 0) {
    tableBodyHtml = `
	<tr>
		<td align="center" style="padding:14px;">
			<font size="-1" face="Arial">No individual game boxscores were recorded on 3rd Base for the ${escapeHtml(option.label)}.</font>
		</td>
	</tr>`
  } else {
    const maxCols = Math.max(1, ...Array.from(byDate.values()).map((b) => b.games.length))
    const rows: string[] = []
    for (const bucket of byDate.values()) {
      const cells = bucket.games
        .map((g) => `\t\t<td align="center"><font size="-1" face="Arial">${formatGameCell(g)}</font></td>`)
        .join("\n")
      const padCount = maxCols - bucket.games.length
      const pads =
        padCount > 0 ? `\n\t\t<td colspan="${padCount}">&nbsp;</td>` : ""
      rows.push(
        `\t<tr>\n\t\t<td align="center"><font size="-1" face="Arial"><strong>${escapeHtml(bucket.dateStr)}</strong></font></td>\n${cells}${pads}\n\t</tr>`,
      )
    }
    tableBodyHtml = rows.join("\n")
  }

  return `<HTML>
<HEAD>
<meta charset="utf-8">
<style>body, td, th { font-family: Arial, Helvetica, sans-serif; color: #000000; }</style>
<TITLE>BASH Schedule — ${escapeHtml(option.label)}</TITLE>
</HEAD>
<BODY bgcolor="white">
<center>
<a href="default.htm"><font color="red" size="-2">Return to BASH Stats Home</font></a>
<br>
<font size="+2" color="blue"><strong>BASH Schedule</strong></font>
<form action="${THIRDBASE_RAW_PREFIX}/bash/liveschedule.asp" name="scheduleForm" method="GET">
<font size="-1" face="Arial">
I am interested in
<select size="1" name="show5">
${selectOptionsHtml}
</select>
<input type="submit" value="Go">
</font>
</form>
<div style="margin:0 auto 10px;max-width:780px;font-size:12px;line-height:1.7;">
	${renderJumpBar("Regular", regOptions)}<br>
	${renderJumpBar("Playoffs", poOptions)}
</div>
<div style="margin:0 auto 8px;font-size:12px;color:#333333;">
	<strong>${escapeHtml(option.label)}</strong> &mdash; ${sorted.length} captured game${sorted.length === 1 ? "" : "s"}
</div>
<table border="1" width="95%" cellpadding="3" cellspacing="0">
${tableBodyHtml}
</table>
</center>
</BODY>
</HTML>
`
}

function scrubDocxMetadata(rawDocx: Buffer): Buffer {
  const docxArchive = parseZipBuffer(rawDocx, 20 * 1024 * 1024)
  const outEntries: ZipWriteEntry[] = []

  for (const [key, meta] of docxArchive.entries) {
    let data = docxArchive.readEntry(key)
    if (!data) continue
    if (key === "docprops/core.xml") {
      let xml = data.toString("utf8")
      xml = xml.replace(/<dc:creator>[\s\S]*?<\/dc:creator>/gi, "<dc:creator></dc:creator>")
      xml = xml.replace(/<cp:lastModifiedBy>[\s\S]*?<\/cp:lastModifiedBy>/gi, "<cp:lastModifiedBy></cp:lastModifiedBy>")
      xml = xml.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "")
      data = Buffer.from(xml, "utf8")
    }
    outEntries.push({ name: meta.name, data, compress: true })
  }

  return buildZipBuffer(outEntries)
}

function auditXltBinary(name: string, buf: Buffer): void {
  const oleMagic = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
  if (!buf.subarray(0, 8).equals(oleMagic)) {
    throw new Error(`Expected OLE2 compound document header in ${name}`)
  }
  if (buf.includes(Buffer.from("_VBA_PROJECT", "utf16le")) || buf.includes(Buffer.from("_VBA_PROJECT", "ascii"))) {
    throw new Error(`Security audit failed: VBA macro stream detected in ${name}`)
  }
  const emailHit = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.exec(buf.toString("latin1"))
  if (emailHit) {
    throw new Error(`PII audit failed: email "${emailHit[0]}" detected in binary ${name}`)
  }
}

function validateOutputEntries(entries: ZipWriteEntry[]): void {
  const failures: string[] = []
  const emailRe = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/
  const mailtoRe = /\bmailto:/i
  const ipLineRe = /\bIP:\s*(?:<[^>]+>)*\s*\d{1,3}(?:\.\d{1,3}){3}/i
  const scriptRe = /<\s*script\b/i
  const onHandlerRe = /<[a-zA-Z][^>]*\s+on[a-z]+\s*=/i
  const jsUriRe = /\b(?:href|src|action)\s*=\s*["']?\s*javascript:/i
  const metaRefreshRe = /<meta\b[^>]*http-equiv\s*=\s*["']?\s*refresh\b/i
  const forbiddenTagRe = /<\s*(?:object|embed|applet)\b/i
  const externalSubresourceRe =
    /<(?:img|iframe|script|link|body|td|table)\b[^>]*(?:src|background|href)\s*=\s*["']?\s*https?:\/\//i

  for (const entry of entries) {
    const lower = entry.name.toLowerCase()
    if (lower.startsWith("_meta/")) continue

    if (lower.endsWith(".docx")) {
      const inner = parseZipBuffer(entry.data, 20 * 1024 * 1024)
      const coreXml = inner.readEntry("docProps/core.xml")?.toString("utf8") ?? ""
      if (/<dc:creator>[^<]+<\/dc:creator>/i.test(coreXml) || /<cp:lastModifiedBy>[^<]+<\/cp:lastModifiedBy>/i.test(coreXml)) {
        failures.push(`${entry.name}: DOCX core.xml still contains creator/lastModifiedBy metadata`)
      }
      continue
    }

    const basePath = lower.split("?")[0]
    const isText = /\.(?:html?|asp|txt|xml|svg)$/.test(basePath)
    if (!isText) continue

    const text = entry.data.toString("utf8")
    if (text.includes("\uFFFD")) failures.push(`${entry.name}: contains U+FFFD mojibake`)
    if (emailRe.test(text)) failures.push(`${entry.name}: surviving email (${emailRe.exec(text)?.[0]})`)
    if (mailtoRe.test(text)) failures.push(`${entry.name}: surviving mailto: attribute`)
    if (ipLineRe.test(text)) failures.push(`${entry.name}: surviving IPv4 poster line`)
    if (scriptRe.test(text)) failures.push(`${entry.name}: surviving <script> tag`)
    if (onHandlerRe.test(text)) failures.push(`${entry.name}: surviving inline on*= handler`)
    if (jsUriRe.test(text)) failures.push(`${entry.name}: surviving javascript: URI`)
    if (metaRefreshRe.test(text)) failures.push(`${entry.name}: surviving meta refresh`)
    if (forbiddenTagRe.test(text)) failures.push(`${entry.name}: surviving object/embed/applet tag`)
    if (!basePath.endsWith(".svg") && externalSubresourceRe.test(text)) {
      failures.push(`${entry.name}: surviving external http(s) subresource (${externalSubresourceRe.exec(text)?.[0]?.slice(0, 80)})`)
    }
  }

  if (failures.length > 0) {
    throw new Error(`Archive validation gate FAILED (${failures.length} issues):\n  - ${failures.slice(0, 20).join("\n  - ")}`)
  }
}

async function main() {
  const inputIdx = process.argv.indexOf("--input")
  const sourceZipPath =
    (inputIdx >= 0 ? process.argv[inputIdx + 1] : undefined) ??
    process.env.THIRDBASE_SOURCE_ZIP ??
    DEFAULT_SOURCE_ZIP

  if (!fs.existsSync(sourceZipPath)) {
    throw new Error(`Source 3rd Base archive not found at ${sourceZipPath}`)
  }

  console.log(`Reading source archive: ${sourceZipPath}`)
  const sourceZip = parseZipBuffer(fs.readFileSync(sourceZipPath), 20 * 1024 * 1024)

  // Step 1: Fetch/load the 8 byte-verified Wayback Machine images
  console.log("Vendoring 8 verified Wayback Machine images...")
  const waybackBuffers = new Map<string, Buffer>()
  for (const asset of WAYBACK_ASSETS) {
    const buf = await fetchWaybackAsset(asset)
    waybackBuffers.set(asset.archivePath, buf)
    console.log(`  ✓ ${asset.archivePath} (${buf.length.toLocaleString()} B)`)
  }

  // Step 2: Strip `www.3rdbase.com/` prefix and ignore macOS junk
  const rawEntries = new Map<string, { canonicalName: string; data: Buffer }>()
  for (const [key, meta] of sourceZip.entries) {
    if (key.startsWith("__macosx/") || key.endsWith("/.ds_store") || key === ".ds_store") continue
    const stripped = meta.name.replace(/^www\.3rdbase\.com\//i, "")
    if (!stripped || stripped.toLowerCase().endsWith("/.ds_store")) continue
    const data = sourceZip.readEntry(key)
    if (!data) continue
    rawEntries.set(stripped.toLowerCase(), { canonicalName: stripped, data })
  }
  console.log(`Loaded ${rawEntries.size} source files from zip.`)

  // Step 3: Build GID -> date map from WhoIs.asp & parse all 517 GameStats.asp files
  const gidDates = new Map<number, string>()
  for (const [lower, { data }] of rawEntries) {
    if (!lower.startsWith("bash/whois.asp?pid=")) continue
    const text = decodeArchiveText(data)
    const re = /GameStats\.asp\?GID=(\d+)[^>]*>([^<]+)</gi
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      gidDates.set(Number.parseInt(m[1], 10), m[2].trim())
    }
  }

  const parsedGames: ParsedGame[] = []
  for (const [lower, { data }] of rawEntries) {
    const gm = /^bash\/gamestats\.asp\?gid=(\d+)$/.exec(lower)
    if (!gm) continue
    const gid = Number.parseInt(gm[1], 10)
    const text = decodeArchiveText(data)
    const seasonMatch = /BASH\s+([^<]+?)\s+Game Stats/i.exec(text)
    if (!seasonMatch) continue
    const teams: string[] = []
    const teamRe = /<font\s+size=4><strong>(.*?)(?:<\/font><\/strong>|<\/strong><\/font>)/gi
    let tm: RegExpExecArray | null
    while ((tm = teamRe.exec(text)) !== null) {
      teams.push(tm[1].trim())
    }
    if (teams.length < 2) continue
    const a = parseTeamAndScore(teams[0])
    const b = parseTeamAndScore(teams[1])
    if (!a || !b) continue
    const dateStr = gidDates.get(gid)
    if (!dateStr) continue

    parsedGames.push({
      gid,
      season: seasonMatch[1].trim(),
      dateStr,
      isoDate: parseUsDateToIso(dateStr),
      teamA: a.team,
      scoreA: a.score,
      teamB: b.team,
      scoreB: b.score,
    })
  }
  console.log(`Parsed ${parsedGames.length} games with verified WhoIs dates across 8 seasons.`)

  // Step 4: Preprocess every source entry
  const externalMap = new Map<string, ExternalLinkRecord>()
  const outputEntries: ZipWriteEntry[] = []

  // First add vendored Wayback images + retro placeholders (stored uncompressed for fast serving)
  for (const [archivePath, data] of waybackBuffers) {
    outputEntries.push({ name: archivePath, data, compress: false })
  }
  outputEntries.push({
    name: "bash/jw/images/photo_not_archived.svg",
    data: PHOTO_NOT_ARCHIVED_SVG,
    compress: true,
  })
  outputEntries.push({
    name: "bash/jw/images/external_img_archived.svg",
    data: EXTERNAL_IMG_ARCHIVED_SVG,
    compress: true,
  })

  for (const [lower, { canonicalName, data }] of rawEntries) {
    // Generated multi-season liveschedule.asp views replace the raw 1-season snapshot
    if (lower === "bash/liveschedule.asp") continue

    const basePath = lower.split("?")[0]
    const isHtml = /\.(?:html?|asp)$/.test(basePath)
    const isTxtOrXml = /\.(?:txt|xml)$/.test(basePath)
    const isImage = /\.(?:gif|jpe?g|png|ico)$/.test(basePath)

    if (isHtml) {
      let html = decodeArchiveText(data)
      if (lower === "bash/index.html" || lower === "bash/default.htm") {
        html = restoreBashIndexHeadlines(html)
      }
      html = scrubPiiFromHtml(lower, html)
      html = stripSecurityHazards(html)
      html = disableFrozenForms(lower, html)
      html = rewriteLinksAndAssets(lower, html, externalMap)
      html = injectHeadCharsetAndBasefont(html)

      // Canonicalize lowercase gamestats/whois filenames so Route Handler canonical casing is consistent
      let outName = canonicalName
      if (lower.startsWith("bash/gamestats.asp?gid=")) {
        outName = `bash/GameStats.asp?GID=${canonicalName.split(/gid=/i)[1]}`
      } else if (lower.startsWith("bash/whois.asp?pid=")) {
        outName = `bash/WhoIs.asp?PID=${canonicalName.split(/pid=/i)[1]}`
      }

      outputEntries.push({ name: outName, data: Buffer.from(html, "utf8"), compress: true })
    } else if (isTxtOrXml) {
      let text = decodeArchiveText(data)
      text = text.replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "")
      outputEntries.push({ name: canonicalName, data: Buffer.from(text, "utf8"), compress: true })
    } else if (basePath.endsWith(".docx")) {
      const scrubbed = scrubDocxMetadata(data)
      outputEntries.push({ name: canonicalName, data: scrubbed, compress: false })
    } else if (basePath.endsWith(".xlt")) {
      auditXltBinary(canonicalName, data)
      outputEntries.push({ name: canonicalName, data, compress: true })
    } else {
      outputEntries.push({ name: canonicalName, data, compress: !isImage })
    }
  }

  // Step 5: Generate all 15 liveschedule.asp views (default `show5=16` + all 14 options + 1991-92)
  for (const option of LIVESCHEDULE_OPTIONS) {
    const cutoff = PLAYOFF_START_DATES[option.season]
    const matching = parsedGames.filter((g) => {
      if (g.season !== option.season) return false
      if (!cutoff) return !option.isPlayoffs
      const isPlayoffGame = g.isoDate >= cutoff
      return option.isPlayoffs ? isPlayoffGame : !isPlayoffGame
    })
    const html = buildLiveScheduleHtml(option, matching)
    const buf = Buffer.from(html, "utf8")
    outputEntries.push({ name: `bash/liveschedule.asp?show5=${option.value}`, data: buf, compress: true })
    if (option.value === "16") {
      outputEntries.push({ name: "bash/liveschedule.asp", data: buf, compress: true })
    }
    console.log(`  Schedule show5=${option.value.padStart(2)} (${option.label}): ${matching.length} games`)
  }

  // Step 6: Store external links manifest inside zip AND emit lib/thirdbase-manifest.ts
  const sortedExternals = Array.from(externalMap.values()).sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  )
  outputEntries.push({
    name: "_meta/external-links.json",
    data: Buffer.from(JSON.stringify(sortedExternals, null, 2), "utf8"),
    compress: true,
  })

  // Step 7: Strict validation gate before writing anything to disk
  console.log("Running strict zero-PII / zero-script / zero-external-asset validation gate...")
  validateOutputEntries(outputEntries)
  console.log(`  ✓ Validation gate passed across all ${outputEntries.length} output entries!`)

  // Step 8: Write data/3rdbase-archive.zip & lib/thirdbase-manifest.ts
  fs.mkdirSync(path.dirname(OUTPUT_ZIP_PATH), { recursive: true })
  const zipBuf = buildZipBuffer(outputEntries)
  fs.writeFileSync(OUTPUT_ZIP_PATH, zipBuf)
  console.log(
    `Wrote ${OUTPUT_ZIP_PATH} (${outputEntries.length} entries, ${(zipBuf.length / 1024 / 1024).toFixed(2)} MB)`,
  )

  const manifestTs = `// Auto-generated by scripts/build-3rdbase-archive.ts — do not edit manually.

export interface ThirdBaseExternalLink {
  id: string
  url: string
  waybackUrl: string
  hostname: string
}

export const THIRDBASE_EXTERNAL_LINKS: Readonly<Record<string, ThirdBaseExternalLink>> = ${JSON.stringify(
    Object.fromEntries(sortedExternals.map((r) => [r.id, r])),
    null,
    2,
  )} as const

export function getThirdBaseExternalLink(id: string | null | undefined): ThirdBaseExternalLink | null {
  if (!id || !Object.prototype.hasOwnProperty.call(THIRDBASE_EXTERNAL_LINKS, id)) {
    return null
  }
  return THIRDBASE_EXTERNAL_LINKS[id] ?? null
}
`
  fs.writeFileSync(OUTPUT_MANIFEST_PATH, manifestTs, "utf8")
  console.log(
    `Wrote ${OUTPUT_MANIFEST_PATH} (${sortedExternals.length} allowlisted external links)`,
  )
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
