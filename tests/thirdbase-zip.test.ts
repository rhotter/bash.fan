import { describe, expect, it } from "vitest"
import { LIVESCHEDULE_OPTIONS } from "@/lib/thirdbase-constants"
import {
  buildZipBuffer,
  getThirdBaseArchive,
  parseZipBuffer,
} from "@/lib/thirdbase-zip"

const WAYBACK_RECOVERED_IMAGES = [
  "bash/images/ice.gif",
  "bash/images/bashlogomedium.gif",
  "bash/images/animgoallight.gif",
  "bash/images/animpuckinnet.gif",
  "bash/images/youtube.gif",
  "bash/images/pretending.jpg",
  "bash/images/cluepon.jpg",
  "bash/jw/images/skatebowl_smalllogo.jpg",
] as const

const SEVEN_WINDOWS_1252_FILES = [
  "bash/jw/bash rulebook.htm",
  "bash/jw/bashlgnd.html",
  "bash/jw/cheatsheet.htm",
  "bash/jw/mb.asp",
  "bash/jw/penaltyChart.htm",
  "bash/jw/reftest.htm",
  "bash/jw/reftestanswers.htm",
] as const

describe("thirdbase-zip Central Directory reader & builder", () => {
  it("round-trips Stored and Deflated entries with O(1) case-insensitive lookup", () => {
    const htmlPayload = Buffer.from("<html><body>".repeat(20) + "Hello 1999 BASH!</body></html>", "utf8")
    const binaryPayload = Buffer.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00])
    const zip = buildZipBuffer([
      { name: "bash/GameStats.asp?GID=100", data: htmlPayload, compress: true },
      { name: "bash/images/tiny.gif", data: binaryPayload, compress: false },
    ])

    const archive = parseZipBuffer(zip)
    expect(archive.entries.size).toBe(2)
    expect(archive.has("BASH/gamestats.asp?gid=100")).toBe(true)
    expect(archive.getMeta("bash/gamestats.asp?gid=100")?.name).toBe("bash/GameStats.asp?GID=100")
    expect(archive.readEntry("BASH/GAMESTATS.ASP?GID=100")?.equals(htmlPayload)).toBe(true)
    expect(archive.readEntry("bash/images/tiny.gif")?.equals(binaryPayload)).toBe(true)
    expect(archive.readEntry("bash/missing.html")).toBeNull()
  })

  it("enforces maxOutputLength against oversized entries", () => {
    const big = Buffer.alloc(4096, 0x41)
    const zip = buildZipBuffer([{ name: "bash/big.html", data: big, compress: true }])
    const archive = parseZipBuffer(zip, 1024)
    expect(() => archive.readEntry("bash/big.html")).toThrow(/exceeds maximum allowed size/)
  })

  it("enforces maxEntryBytes on compressedSize and rejects Stored size mismatches", () => {
    // Build a 2048-byte Stored entry, then forge Central Directory uncompressedSize = 16
    const storedZip = Buffer.from(
      buildZipBuffer([{ name: "bash/stored.bin", data: Buffer.alloc(2048, 0x42), compress: false }]),
    )
    const cdOffset = storedZip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
    expect(cdOffset).toBeGreaterThan(0)
    // Patch Central Directory uncompressedSize (offset + 24) to 16 while compressedSize stays 2048
    storedZip.writeUInt32LE(16, cdOffset + 24)

    const cappedArchive = parseZipBuffer(storedZip, 1024)
    expect(() => cappedArchive.readEntry("bash/stored.bin")).toThrow(/exceeds maximum allowed size/)

    const largerCapArchive = parseZipBuffer(storedZip, 4096)
    expect(() => largerCapArchive.readEntry("bash/stored.bin")).toThrow(/size mismatch/)
  })

  it("rejects corrupt or truncated buffers", () => {
    expect(() => parseZipBuffer(Buffer.from("not a zip"))).toThrow(/Invalid ZIP/)
    expect(() => parseZipBuffer(Buffer.alloc(64, 0))).toThrow(/End of Central Directory/)
  })
})

describe("data/3rdbase-archive.zip integrity, privacy & security invariants", () => {
  const archive = getThirdBaseArchive()

  it("contains all 39 original bash/jw/images plus all 8 Wayback-recovered images with valid headers", () => {
    const jwImages = archive
      .listKeys()
      .filter((k) => k.startsWith("bash/jw/images/") && /\.(?:gif|jpe?g)$/.test(k))
    // 39 original + 1 localized skatebowl_smalllogo.jpg = 40 gif/jpg images under bash/jw/images/
    expect(jwImages.length).toBe(40)

    for (const imgPath of WAYBACK_RECOVERED_IMAGES) {
      const buf = archive.readEntry(imgPath)
      expect(buf, `Missing Wayback asset ${imgPath}`).not.toBeNull()
      if (imgPath.endsWith(".gif")) {
        const hdr = buf!.subarray(0, 6).toString("ascii")
        expect(["GIF87a", "GIF89a"]).toContain(hdr)
      } else {
        expect(buf![0]).toBe(0xff)
        expect(buf![1]).toBe(0xd8)
        expect(buf![2]).toBe(0xff)
      }
    }
  })

  it("has zero surviving emails, mailto:, IPv4 lines, scripts, inline handlers, javascript: URIs, mojibake, or external subresources across all entries", () => {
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

    const violations: string[] = []

    for (const key of archive.listKeys()) {
      if (key.startsWith("_meta/")) continue
      const buf = archive.readEntry(key)
      expect(buf).not.toBeNull()

      if (key.endsWith(".docx")) {
        const docx = parseZipBuffer(buf!, 20 * 1024 * 1024)
        const coreXml = docx.readEntry("docProps/core.xml")?.toString("utf8") ?? ""
        if (/<dc:creator>[^<]+<\/dc:creator>/i.test(coreXml)) {
          violations.push(`${key}: creator metadata not scrubbed`)
        }
        if (/<cp:lastModifiedBy>[^<]+<\/cp:lastModifiedBy>/i.test(coreXml)) {
          violations.push(`${key}: lastModifiedBy metadata not scrubbed`)
        }
        continue
      }

      if (key.endsWith(".xlt")) {
        expect(buf!.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))).toBe(true)
        expect(buf!.includes(Buffer.from("_VBA_PROJECT", "utf16le"))).toBe(false)
        continue
      }

      const base = key.split("?")[0] ?? ""
      if (!/\.(?:html?|asp|txt|xml|svg)$/.test(base)) continue

      const text = buf!.toString("utf8")
      if (text.includes("\uFFFD")) violations.push(`${key}: mojibake U+FFFD`)
      if (emailRe.test(text)) violations.push(`${key}: email ${emailRe.exec(text)?.[0]}`)
      if (mailtoRe.test(text)) violations.push(`${key}: mailto:`)
      if (ipLineRe.test(text)) violations.push(`${key}: IPv4 line`)
      if (scriptRe.test(text)) violations.push(`${key}: <script>`)
      if (onHandlerRe.test(text)) violations.push(`${key}: inline on*=`)
      if (jsUriRe.test(text)) violations.push(`${key}: javascript: URI`)
      if (metaRefreshRe.test(text)) violations.push(`${key}: meta refresh`)
      if (forbiddenTagRe.test(text)) violations.push(`${key}: object/embed/applet`)
      if (!base.endsWith(".svg") && externalSubresourceRe.test(text)) {
        violations.push(`${key}: external subresource`)
      }
    }

    expect(violations).toEqual([])
  })

  it("transcodes all 7 Windows-1252 files cleanly to UTF-8 without mojibake", () => {
    for (const file of SEVEN_WINDOWS_1252_FILES) {
      const text = archive.readEntry(file)?.toString("utf8") ?? ""
      expect(text.length, `Empty ${file}`).toBeGreaterThan(200)
      expect(text).not.toContain("\uFFFD")
      expect(text.toLowerCase()).toContain('<meta charset="utf-8">')
    }
    // Verify smart quotes survived Windows-1252 -> UTF-8 decode on bashlgnd.html
    const legends = archive.readEntry("bash/jw/bashlgnd.html")!.toString("utf8")
    expect(legends).toContain("\u2018Captain\u2019")

    // Verify visible prose in bash rulebook.htm keeps historical 3rdbase URL intact (not rewritten to /3rdbase/raw/...)
    const rulebook = archive.readEntry("bash/jw/bash rulebook.htm")!.toString("utf8")
    expect(rulebook).not.toContain("Message Board at /3rdbase/raw/")
    expect(rulebook).toContain("3rdbase.com/bash/jw/mb.asp")
  })

  it("restores and explicitly flags the 1998-99 headlines and animated GIFs on bash/index.html", () => {
    const html = archive.readEntry("bash/index.html")!.toString("utf8")
    expect(html).toContain("Archival Note:")
    expect(html).toContain("take the 98-99 Championship")
    expect(html).toContain("images/animgoallight.gif")
    expect(html).toContain("images/animpuckinnet.gif")
    expect(html).toContain("images/bashlogomedium.gif")
    expect(html).toContain("images/ice.gif")
  })

  it("generates all 15 liveschedule.asp views (14 Regular Season + Playoff schedules plus 1991-92 note)", () => {
    let totalGameLinks = 0
    for (const opt of LIVESCHEDULE_OPTIONS) {
      const html = archive.readEntry(`bash/liveschedule.asp?show5=${opt.value}`)?.toString("utf8")
      expect(html, `Missing schedule show5=${opt.value}`).toBeDefined()
      expect(html).toContain('method="GET"')
      expect(html).toContain('value="Go"')
      const links = html!.match(/GameStats\.asp\?GID=\d+/g) ?? []
      if (opt.value === "9") {
        expect(links.length).toBe(0)
        expect(html).toContain("No individual game boxscores were recorded")
      } else {
        expect(links.length, `Expected games for ${opt.label}`).toBeGreaterThan(0)
        totalGameLinks += links.length
      }
    }
    expect(totalGameLinks).toBe(517)
  })
})
