import { NextRequest } from "next/server"
import { describe, expect, it } from "vitest"
import { GET } from "@/app/3rdbase/raw/[[...path]]/route"
import { LIVESCHEDULE_OPTIONS } from "@/lib/thirdbase-constants"
import { THIRDBASE_EXTERNAL_LINKS } from "@/lib/thirdbase-manifest"

async function callRaw(urlPath: string): Promise<Response> {
  const fullUrl = new URL(urlPath, "https://bayareastreethockey.com")
  const req = new NextRequest(fullUrl)
  const prefix = "/3rdbase/raw"
  let tail = fullUrl.pathname.slice(prefix.length).replace(/^\/+/, "")
  if (tail.endsWith("/")) {
    tail = tail.slice(0, -1)
  }
  const segments = tail
    ? tail.split("/").map((seg) => decodeURIComponent(seg))
    : []
  return GET(req, { params: Promise.resolve({ path: segments }) })
}

describe("GET /3rdbase/raw/[[...path]] Route Handler", () => {
  it("redirects bare root and directory roots directly to explicit index.html via 308 (no trailing-slash loop)", async () => {
    const rootRes = await callRaw("/3rdbase/raw")
    expect(rootRes.status).toBe(308)
    expect(rootRes.headers.get("location")).toBe("/3rdbase/raw/bash/jw/index.html")
    expect(rootRes.headers.get("x-robots-tag")).toBe("noindex, nofollow, noarchive, nosnippet")

    const dirCases: Array<[string, string]> = [
      ["/3rdbase/raw/bash", "/3rdbase/raw/bash/index.html"],
      ["/3rdbase/raw/bash/", "/3rdbase/raw/bash/index.html"],
      ["/3rdbase/raw/BASH/?GID=100", "/3rdbase/raw/bash/index.html"],
      ["/3rdbase/raw/bash/jw", "/3rdbase/raw/bash/jw/index.html"],
      ["/3rdbase/raw/bash/jw/", "/3rdbase/raw/bash/jw/index.html"],
      ["/3rdbase/raw/bash/fb", "/3rdbase/raw/bash/fb/index.html"],
      ["/3rdbase/raw/bash/fb/", "/3rdbase/raw/bash/fb/index.html"],
    ]
    for (const [input, expected] of dirCases) {
      const res = await callRaw(input)
      expect(res.status, input).toBe(308)
      expect(res.headers.get("location"), input).toBe(expected)
    }

    const indexRes = await callRaw("/3rdbase/raw/bash/index.html")
    expect(indexRes.status).toBe(200)
    expect(indexRes.headers.get("content-type")).toBe("text/html; charset=utf-8")
  })

  it("canonicalizes IIS case-insensitivity, query ordering, and strips unknown query params via 308", async () => {
    const lowerRes = await callRaw("/3rdbase/raw/bash/gamestats.asp?gid=100")
    expect(lowerRes.status).toBe(308)
    expect(lowerRes.headers.get("location")).toBe("/3rdbase/raw/bash/GameStats.asp?GID=100")

    const reorderedRes = await callRaw("/3rdbase/raw/bash/fb/ViewEntry.asp?Entry=1&Week=1")
    expect(reorderedRes.status).toBe(308)
    expect(reorderedRes.headers.get("location")).toBe(
      "/3rdbase/raw/bash/fb/ViewEntry.asp?Week=1&Entry=1",
    )

    const utmRes = await callRaw("/3rdbase/raw/bash/GameStats.asp?GID=100&utm_source=chat")
    expect(utmRes.status).toBe(308)
    expect(utmRes.headers.get("location")).toBe("/3rdbase/raw/bash/GameStats.asp?GID=100")

    const canonicalRes = await callRaw("/3rdbase/raw/bash/GameStats.asp?GID=100")
    expect(canonicalRes.status).toBe(200)
    const html = await canonicalRes.text()
    expect(html).toContain("Roadrunners")
    expect(html).toContain("LandSharks")
  })

  it("emits strict CSP, security, SEO, and Vercel Edge cache headers (no Vary: Cookie) on HTML pages", async () => {
    const res = await callRaw("/3rdbase/raw/bash/jw/index.html")
    expect(res.status).toBe(200)

    const csp = res.headers.get("content-security-policy") ?? ""
    expect(csp).toContain("default-src 'none'")
    expect(csp).toContain("script-src 'none'")
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("img-src 'self' data:")
    expect(csp).toContain("frame-ancestors 'self'")
    expect(csp).toContain("form-action 'none'")

    expect(res.headers.get("x-content-type-options")).toBe("nosniff")
    expect(res.headers.get("x-frame-options")).toBe("SAMEORIGIN")
    expect(res.headers.get("referrer-policy")).toBe("no-referrer")
    expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin")
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow, noarchive, nosnippet")
    expect(res.headers.get("cache-control")).toContain("public")
    expect(res.headers.get("vercel-cdn-cache-control")).toBe("public, s-maxage=31536000")
    expect(res.headers.get("vary")).toBeNull()
  })

  it("relaxes form-action to 'self' ONLY on liveschedule.asp and serves all 15 schedule views", async () => {
    for (const opt of LIVESCHEDULE_OPTIONS) {
      const res = await callRaw(`/3rdbase/raw/bash/liveschedule.asp?show5=${opt.value}`)
      expect(res.status, `Schedule show5=${opt.value}`).toBe(200)
      expect(res.headers.get("content-security-policy")).toContain("form-action 'self'")
      const html = await res.text()
      expect(html).toContain(opt.label)
    }

    // Verify other ASP pages keep form-action 'none'
    const statRes = await callRaw("/3rdbase/raw/bash/liveteamstats.asp")
    expect(statRes.status).toBe(200)
    expect(statRes.headers.get("content-security-policy")).toContain("form-action 'none'")
    const statHtml = await statRes.text()
    expect(statHtml).toContain("disabled>")
    expect(statHtml).toContain("Archival snapshot")
  })

  it("serves Wayback-recovered images and original 1999 images with HTTP 200 and proper MIME types", async () => {
    const cases: Array<[string, string]> = [
      ["/3rdbase/raw/bash/images/ice.gif", "image/gif"],
      ["/3rdbase/raw/bash/images/bashlogomedium.gif", "image/gif"],
      ["/3rdbase/raw/bash/images/animgoallight.gif", "image/gif"],
      ["/3rdbase/raw/bash/images/animpuckinnet.gif", "image/gif"],
      ["/3rdbase/raw/bash/images/youtube.gif", "image/gif"],
      ["/3rdbase/raw/bash/images/pretending.jpg", "image/jpeg"],
      ["/3rdbase/raw/bash/images/cluepon.jpg", "image/jpeg"],
      ["/3rdbase/raw/bash/jw/images/skatebowl_smalllogo.jpg", "image/jpeg"],
      ["/3rdbase/raw/bash/jw/images/bashlogo.gif", "image/gif"],
      ["/3rdbase/raw/bash/jw/images/champ99.jpg", "image/jpeg"],
      ["/3rdbase/raw/bash/jw/images/photo_not_archived.svg", "image/svg+xml; charset=utf-8"],
    ]

    for (const [urlPath, expectedMime] of cases) {
      const res = await callRaw(urlPath)
      expect(res.status, urlPath).toBe(200)
      expect(res.headers.get("content-type")).toBe(expectedMime)
      expect(res.headers.get("x-content-type-options")).toBe("nosniff")
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow, noarchive, nosnippet")
      expect(res.headers.get("vercel-cdn-cache-control")).toBe("public, s-maxage=31536000")
      const bytes = new Uint8Array(await res.arrayBuffer())
      expect(bytes.length).toBeGreaterThan(100)
    }
  })

  it("serves Fantasy BASH pages and redirects LB=0 Totals to index.html", async () => {
    const lb0 = await callRaw("/3rdbase/raw/bash/fb/default.asp?LB=0")
    expect(lb0.status).toBe(308)
    expect(lb0.headers.get("location")).toBe("/3rdbase/raw/bash/fb/index.html")

    const fbIndex = await callRaw("/3rdbase/raw/bash/fb/index.html")
    expect(fbIndex.status).toBe(200)
    const html = await fbIndex.text()
    expect(html).toContain("BlueCheezWhiz")
    expect(html).toContain("Punks with Palm Pilots")
    expect(html).toContain("disabled>")

    const entry = await callRaw("/3rdbase/raw/bash/fb/ViewEntry.asp?Week=1&Entry=1")
    expect(entry.status).toBe(200)
  })

  it("enforces _external manifest allowlist and rejects arbitrary URLs", async () => {
    const validId = Object.keys(THIRDBASE_EXTERNAL_LINKS)[0]
    expect(validId).toBeDefined()

    const okRes = await callRaw(`/3rdbase/raw/_external?id=${validId}`)
    expect(okRes.status).toBe(200)
    const okHtml = await okRes.text()
    expect(okHtml).toContain("https://web.archive.org/web/1999/")

    const badRes = await callRaw("/3rdbase/raw/_external?id=https://evil.example")
    expect(badRes.status).toBe(404)

    const missingRes = await callRaw("/3rdbase/raw/_external?id=doesnotexist")
    expect(missingRes.status).toBe(404)
  })

  it("serves .xlt and .docx downloads with attachment, strict MIME, and sandbox CSP", async () => {
    const xlt = await callRaw("/3rdbase/raw/bash/jw/hwatts10Scoring.xlt")
    expect(xlt.status).toBe(200)
    expect(xlt.headers.get("content-type")).toBe("application/vnd.ms-excel")
    expect(xlt.headers.get("content-disposition")).toBe('attachment; filename="hwatts10Scoring.xlt"')
    expect(xlt.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox")
    expect(xlt.headers.get("x-content-type-options")).toBe("nosniff")
    expect(xlt.headers.get("x-robots-tag")).toBe("noindex, nofollow, noarchive, nosnippet")

    const docx = await callRaw("/3rdbase/raw/bash/jw/BASH%20Rulebook%202014.docx")
    expect(docx.status).toBe(200)
    expect(docx.headers.get("content-type")).toBe(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )
    expect(docx.headers.get("content-disposition")).toBe(
      'attachment; filename="BASH Rulebook 2014.docx"',
    )
    expect(docx.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox")
  })

  it("returns 404 archival tombstone for missing captures, invalid show5, traversal segments, and internal _meta files", async () => {
    const missingPaths = [
      "/3rdbase/raw/bash/GameStats.asp?GID=290",
      "/3rdbase/raw/bash/GameStats.asp?GID=416",
      "/3rdbase/raw/bash/9798Reg/",
      "/3rdbase/raw/bash/fb/default.asp?LB=13",
      "/3rdbase/raw/bash/liveschedule.asp?show5=999",
      "/3rdbase/raw/_meta/external-links.json",
    ]
    for (const p of missingPaths) {
      const res = await callRaw(p)
      expect(res.status, p).toBe(404)
      expect(res.headers.get("cache-control")).toBe("public, max-age=60")
      expect(res.headers.get("vercel-cdn-cache-control")).toBe("public, s-maxage=300")
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow, noarchive, nosnippet")
      const html = await res.text()
      expect(html).toContain("Page Not Captured in the 3rd Base Archive")
    }

    // Explicit traversal, dot-segment, backslash, and control-char segments passed directly to GET
    const unsafeSegmentCases: string[][] = [
      ["bash", "..", "package.json"],
      ["bash", ".", "index.html"],
      ["bash\\jw\\index.html"],
      ["bash", "bad\u0000seg"],
    ]
    for (const segments of unsafeSegmentCases) {
      const req = new NextRequest("https://bayareastreethockey.com/3rdbase/raw/unsafe")
      const res = await GET(req, { params: Promise.resolve({ path: segments }) })
      expect(res.status, JSON.stringify(segments)).toBe(404)
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow, noarchive, nosnippet")
    }
  })
})
