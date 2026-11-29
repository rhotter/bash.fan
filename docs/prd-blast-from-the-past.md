# PRD: Blast from the Past — 1990s BASH Website (`/3rdbase`)

> **Status:** Approved — Ready for Implementation Planning  
> **Author:** BASH Development Team  
> **Created:** 2026-11-23  
> **Updated:** 2026-11-23 (Post-`/grill-me` design lock)  
> **Branch / Worktree:** `blast_from_the_past` (`.worktrees/blast_from_the_past`)  
> **Source Archive:** `kaylesworth/bash-scraper/www.3rdbase.com.zip` (SHA `d6414b2`, 1,122 files, 15.3 MB uncompressed)

---

## Executive summary

Bay Area Street Hockey (BASH) turns 35 in 2026 (`1991–2026`), yet most current players have never seen how the league lived online in the late 1990s. Kevin Aylesworth preserved a 1,122-file crawl of BASH's original home on `www.3rdbase.com` — spanning **John Wilson's 1999 BASH Home** (Champions 1992–99, 24 BASH Legends portraits, Clarke's Remarks, Ref Sheet, and Message Board snapshots), **Steve Paltiel's Historical Stats Hub** (518 game summaries with 508 hand-written 1992–2000 game recaps and 271 player profiles), and the **2000 Fantasy BASH** league.

This PRD specifies a dedicated **`/3rdbase`** experience linked from the **`/about`** page (`Blast from the Past · 1991–2000` → `1990s BASH Website (3rd Base)`), keeping the 4-tab header clean and adding no footer clutter. Visitors step into an authentic, near-verbatim 1990s archive rendered inside a zero-JavaScript, sandboxed `<iframe>` framed by the persistent modern BASH `SiteHeader` and a slim neutral **1990s BASH Archive** toolbar (desktop pills + `Extras` dropdown; compact `Jump to...` dropdown + dismissible *"Smartphones didn't exist in 1999"* banner on mobile).

The archive is stored as a single preprocessed compressed bundle (`data/3rdbase-archive.zip`, ~3.4 MB), served by an edge-cached Next.js Route Handler with strict Content-Security-Policy isolation, clean silent build-time PII removal (emails and IPv4 addresses stripped), all **8 verified Wayback Machine images** restored (including uncommented 1998–99 headlines & animated goal-light/puck GIFs explicitly flagged on `bash/index.html`), zero external egress, a parent React `<Dialog>` for expired external 1990s links, and a working zero-JS season switcher on `liveschedule.asp` covering all **14 Regular Season + Playoff schedules** across 1992–2000.

---

## Problem statement

Today's modern BASH website excels at live scores, standings, playoff odds, and statistical leaderboards, and the Postgres database already carries numerical stats back to `1991–1992`. However, raw tables cannot convey the culture, humor, visual aesthetic, and community voice of 1990s BASH — the 1992–1999 championship photos, John Wilson's *BASH Legends* biographies, Danny Clarke's commentary, Steve Paltiel's weekly game write-ups, or Y2K Fantasy BASH teams like *Punks with Palm Pilots*.

Dropping Kevin's raw zip directly into `public/` does not work safely or faithfully:
1. **CSS & layout collision:** `app/layout.tsx` globally applies Tailwind CSS v4 Preflight, `Inter` typography, and `SiteFooter`; injecting raw 1990s HTML inline breaks `<body bgcolor/background>`, `<table border>`, quirks-mode rendering, and inline GIFs.
2. **Routing & query-string mismatch:** Over 1,000 archive files are IIS `.asp` captures keyed by query strings (`GameStats.asp?GID=100`, `WhoIs.asp?PID=203`, `ViewEntry.asp?Week=1&Entry=1`) with inconsistent casing (`WhoIs.asp` vs `whois.asp`). Static hosting in `public/` cannot resolve literal `?` filenames or serve `.asp` files as `text/html`.
3. **Security & privacy risk:** BASH admin and scorekeeper auth use same-origin cookies (`admin_session` with `SameSite=Lax`), and `next.config.mjs` currently sets no CSP headers. The raw zip also contains 49 player emails, 7 contact emails, 74 poster IPv4 addresses, expired 1990s external domains susceptible to squatting, and broken `http://` external images.
4. **Dead ASP POST forms, orphaned files & missing assets:** Seven ASP stat/schedule pages only captured their default `1999–2000` POST view, stranding ~459 of the 517 captured 1992–2000 game recaps behind broken dropdowns; 16 archived files (`clarke.html`, `mb-a.asp`, legacy rulebooks, `.xlt` Excel templates) have zero incoming links; and 8 iconic images (`ice.gif`, `bashlogomedium.gif`, `animgoallight.gif`, `animpuckinnet.gif`, `skatebowl.com/smalllogo.jpg`, etc.) are missing from the zip.

---

## Target users

- **Current BASH players (newcomers & veterans):** Curious to explore league history, read about founding legends, look up veteran teammates' 1990s player profiles, and experience the 90s look and feel during BASH's 35th anniversary year.
- **BASH alumni & 1990s veterans:** Nostalgic visitors re-reading old game recaps, checking 1992–99 championship photos, and sharing deep links to specific games or Legends bios in league chat.
- **BASH commissioners / maintainers:** Need a zero-maintenance, low-footprint feature with zero database tables, no new external cloud infra/env vars, strong privacy/security guardrails, and clear search-engine isolation so 1990s rules and contacts never pollute Google results.

---

## Current state

### Codebase surfaces (`.worktrees/blast_from_the_past` @ `221f603`)
- **Navigation (`components/site-header.tsx:10-15,74-81`):** Flat 4-tab `SiteHeader` (`Scores`, `Standings`, `Stats`, `About`) mounted once in `app/layout.tsx:56`. `About` highlights automatically for `/about`, `/about/*`, `/how-to`, and `/rulebook`.
- **About Hub (`app/about/page.tsx:45-68`):** Hosts a 2-column Quick Links card grid linking to `/rulebook` and `/how-to`.
- **Footer (`components/conditional-footer.tsx:11-15`):** Renders `SiteFooter` on all routes except `/admin*`.
- **Viewport (`app/layout.tsx:37-42`):** Exports `viewport = { width: 'device-width', initialScale: 1, maximumScale: 1 }`, which currently disables mobile pinch-to-zoom globally.
- **Static & Raw Precedents:** `public/mobile/{privacy,support}.html` (raw standalone HTML bypassing `app/layout.tsx`), `app/llms.txt/route.ts` (raw `Response` Route Handler with CDN `Cache-Control`), `data/historical-traded-players.json` (static repo dataset), and `next.config.mjs:14-18` (`outputFileTracingIncludes` for dynamic `fs` reads on Vercel).
- **Security Headers & Storage:** `next.config.mjs` defines no CSP or framing headers; Cloudflare R2 (`@aws-sdk/client-s3`) is configured only in production for video capture (absent in `.env.local` and previews).

### 3rd Base Archive Inventory (`www.3rdbase.com.zip`)

| Section | Files | Uncompressed | Key Contents | Notable Quirks / Gaps |
| --- | ---: | ---: | --- | --- |
| **John Wilson's 1999 Site (`bash/jw/`)** | 18 HTML/ASP/txt | 1.41 MB | `index.html` (1999 home), `bashinfo.html`, `bashchmp.html` (1992–99 champs), `bashlgnd.html`, `clarke.html` *(orphaned)*, `contacts.html`, `rules.asp`, `cheatsheet.htm` *(orphaned)*, `penaltyChart.htm`, `bash rulebook.{htm,txt}` *(orphaned)*, `reftest*.htm`, `mb.asp` (9 posts, Jan 2020), `mb-a.asp` *(orphaned, 65 posts, Feb 2016)*, `mb_post.asp` | 7 emails in `contacts.html` (inside `mailto:` around names); 74 IPv4 addresses in `mb*.asp`; 7 `windows-1252` files; external images + YouTube iframe in `mb*.asp`; dead `skatebowl.com` logo |
| **1999 Images (`bash/jw/images/`)** | 39 images | 0.44 MB | `bashlogo.gif`, `bashcup.jpg`, `champ92.jpg`–`champ99.jpg`, `clarke.gif`, `friedman.jpg`, `keeler.gif`, `sportability.gif`, `skatepro.gif`, 24 Legends portraits | Missing `b_cole.jpg`, `p_caicco.jpg`, placeholder `xxx.jpg` (confirmed absent on Wayback) |
| **Legacy Downloads (`bash/jw/`)** | 4 binaries *(orphaned)* | 3.91 MB | `hwatts.xlt` (1.63 MB), `hwatts10Scoring.xlt` (2.26 MB), `hwatts10Standings.xlt` (123 KB), `BASH Rulebook 2014.docx` (84 KB) | No VBA streams detected in quick scan; requires one-time `oletools` audit + metadata scrub + attachment headers; surfaced via `Extras` dropdown |
| **Steve Paltiel's Stats Hub (`bash/`)** | 12 core files | 0.15 MB | `index.html` / `default.htm` (last updated `11/17/00 11pm`, with 13 classic 1998–99 headlines + 20/20 valid links + animated GIFs inside HTML comments), `favicon.ico`, `liveteamstats.asp`, `customstats.asp`, `customStatsCumulative.asp`, `customgoalstats.asp`, `customgoalStatsCumulative.asp`, `liveroster.asp` (272 player links), `liveschedule.asp` | Missing `bash/images/{ice,bashlogomedium,animgoallight,animpuckinnet,youtube}.gif` (all 5 verified 200 OK on Wayback); 7 POST forms stuck on `1999–2000` |
| **Game Recaps (`bash/GameStats.asp?GID=*`)** | 518 files | 3.68 MB | **517 parsed games** across 8 seasons (`1992–93` through `1999–00`), **508 with narrative recaps**, plus 1 empty stub (`GID=473`) | `GID=290` & `GID=416` uncaptured (not in Wayback); **100% of 517 games (`0` missing)** have exact dates in `WhoIs.asp`, cleanly separating all 6 playoff brackets from 3-games-per-Saturday regular seasons |
| **Player Profiles (`bash/WhoIs.asp?PID=*`)** | 271 files | 2.89 MB | Bios, position, shot, height/weight, profession, acquired/relinquished notes, game logs | 49 contain legacy personal emails (222 already empty); 0 contain birthdates; 7 use lowercase `whois.asp` |
| **2000 Fantasy BASH (`bash/fb/`)** | 260 files | 2.12 MB | `index.html` (YTD leaderboard, 35 teams incl. *BlueCheezWhiz*, *Punks with Palm Pilots*), 17 weekly leaderboards (`LB=1..19`), 18 player sheets (`ViewPlayers.asp`), 224 weekly rosters (`ViewEntry.asp`) | Zero PII; missing `LB=13/18/20` & `new.asp`; dead login POST form (`login_pr.asp`); not linked from `bash/jw/index.html` |
| **Total (excluding `.DS_Store`)** | **1,122** | **15.3 MB** | Complete 1990s–2000 BASH time capsule | Compresses to **~3.4 MB** preprocessed `.zip` (including 8 recovered Wayback images + 14 generated schedule views) |

---

## Proposed solution

### 1. Placement & Entry Point
- **Route:** Dedicated `/3rdbase` route (`app/3rdbase/page.tsx`).
- **Header & Footer:** Keep the 4-tab `SiteHeader` untouched; add `"/3rdbase"` to the `"about"` active-tab list in `components/site-header.tsx:78` (alongside `/how-to` and `/rulebook`). Suppress `ConditionalFooter` on `/3rdbase` (`components/conditional-footer.tsx:13`) to prevent the double-scrollbar trap. Do **not** add a footer link.
- **Discovery on `/about`:** Expand the Quick Links grid in `app/about/page.tsx:45-68` from 2 columns to 3 (`sm:grid-cols-3`) by adding a museum-framed exhibit card:
  - Eyebrow: `Blast from the Past · 1991–2000`
  - Title: `1990s BASH Website (3rd Base)`
  - Styled strictly with existing neutral shadcn tokens (`AGENTS.md:31-33`).

### 2. Always-Framed "1990s BASH Archive" Shell (`app/3rdbase/page.tsx`)
Visitors always stay framed inside the persistent modern BASH `SiteHeader` plus a slim (~40px) neutral toolbar wrapping an isolated viewport-filled `<iframe>`:

```
Desktop (>= 640px):
┌─────────────────────────────────────────────────────────────────────────────┐
│ [BASH 35th Logo]                     [Search] Scores Standings Stats [About]│ ← SiteHeader (persistent)
├─────────────────────────────────────────────────────────────────────────────┤
│ 1990s BASH Archive · [1999 Home] [Legends] [Champions] [90s Stats]          │ ← Slim toolbar (~40px)
│   [Fantasy BASH] [Msg Board] [Extras ▾]   www.3rdbase.com/...  [Copy] [Info]│   (neutral shadcn tokens)
├─────────────────────────────────────────────────────────────────────────────┤
│ (Contextual strip only on old rule pages:                                   │
│  "Viewing archived rules — Current Official Rulebook →")                    │
├─────────────────────────────────────────────────────────────────────────────┤
│                 <iframe src="/3rdbase/raw/bash/jw/index.html"               │ ← Isolated 1990s HTML canvas
│                         sandbox="allow-same-origin allow-forms              │   (zero Tailwind collision,
│                                  allow-downloads">                          │    quirks mode intact,
│                   [Authentic 1999 John Wilson BASH Home]                    │    single vertical scroll)
└─────────────────────────────────────────────────────────────────────────────┘

Mobile (< 640px):
┌──────────────────────────────────────────────────────────┐
│ [BASH 35th Logo]             [Search] Scores ... [About] │
├──────────────────────────────────────────────────────────┤
│ Smartphones didn't exist in 1999 — best viewed on     × │ ← Dismissible mobile-only banner
│ desktop.                                                 │
├──────────────────────────────────────────────────────────┤
│ [Jump to: 1999 Home ▾]      [Fit | 100%] [Copy] [Info]   │ ← Single compact toolbar row
├──────────────────────────────────────────────────────────┤
│                 <iframe> (default: 100% pan + pinch)     │
└──────────────────────────────────────────────────────────┘
```

- **Default Front Door:** `/3rdbase` loads `/3rdbase/raw/bash/jw/index.html` (John Wilson's 1999 BASH Home).
- **Desktop Quick-Jump Pills + `Extras` Dropdown (collapsed into one `Jump to...` select on mobile):**
  - Primary exhibits: `1999 Home` (`bash/jw/index.html`), `Legends` (`bash/jw/bashlgnd.html`), `Champions` (`bash/jw/bashchmp.html`), `90s Stats` (`bash/index.html`), `Fantasy BASH` (`bash/fb/index.html`), `Msg Board` (`bash/jw/mb.asp`).
  - `Extras` dropdown (surfacing the orphaned gems without modifying 1999 HTML): `Clarke's Remarks` (`bash/jw/clarke.html`), `Ref Cheat Sheet` (`bash/jw/cheatsheet.htm`), `Ref Test` (`bash/jw/reftest.htm`), `Ref Test Answers` (`bash/jw/reftestanswers.htm`), `Penalty Chart` (`bash/jw/penaltyChart.htm`), `Original Rulebook (HTML)` (`bash/jw/bash rulebook.htm`), `2016 Msg Board Archive` (`bash/jw/mb-a.asp`), and downloads (`2014 Rulebook .docx`, `Scoring Templates .xlt`).
- **Contextual Archived-Rules Notice:** Whenever the active archive path is a legacy rules/ref document (`rules.asp`, `cheatsheet.htm`, `penaltyChart.htm`, `bash rulebook.htm`, `bash rulebook.txt`, `reftest.htm`, `reftestanswers.htm`), display a slim neutral strip in the outer toolbar: *"Viewing archived rules — Current Official Rulebook →"* linking to `/rulebook`.
- **Live Legacy URL Display & Shareable Deep Links:** On iframe `onLoad`, the parent shell reads `iframe.contentWindow.location` (permitted by `allow-same-origin` without `allow-scripts`), displays `www.3rdbase.com/bash/...`, and mirrors it into `/3rdbase?p=<encoded-inner-path>` using `window.history.replaceState` (preventing the WHATWG joint-session-history double-Back bug). Cold-loading `/3rdbase?p=bash%2FGameStats.asp%3FGID%3D100` opens that exact game recap directly.
- **Compact `Info` Popover:** Credits John Wilson (1999 portal), Steve Paltiel (1991–2000 stats & recaps), and Kevin Aylesworth (archive preservation); discloses our archival adjustments (silent redaction of personal emails & IP addresses, restoration of commented-out 1998–99 headlines on `bash/index.html`, read-only 2016/2020 message boards, Protected View notice for legacy `.xlt` downloads); and provides a takedown/redaction contact (`sf.bash.hockey@gmail.com`).

### 3. Restored 1998–99 Headlines on `bash/index.html`
- On Steve Paltiel's Stats Hub (`bash/index.html`, last updated `11/17/00 11pm`), uncomment the classic 1998–99 headlines, trade blurbs (all **20/20** `GameStats.asp` and `WhoIs.asp` links verified present in the archive), and the animated goal-light + puck-in-net GIFs (`animgoallight.gif`, `animpuckinnet.gif`).
- Clearly flag the uncommented block with an unobtrusive retro archival callout right above it (e.g., `[Archival note: 1998–99 headlines & GIFs below were restored from Steve Paltiel's commented-out HTML]`) so league members enjoy the full 90s vibe while preserving historical honesty.

### 4. Hybrid ASP Form Handling (Zero-JS Inside Iframe)
- **`liveschedule.asp` (All 14 Seasons + Playoffs Live):** At archive prep time, parse all 517 valid `GameStats.asp?GID=*` files and pair every game (`0` missing dates) with its exact date from `WhoIs.asp`. Split the 6 playoff seasons (`1992–93`, `1993–94`, `1994–95`, `1995–96`, `1996–97`, `1998–99`) cleanly from the 3-games-per-Saturday regular seasons, mapping **1-to-1** to all 14 original `<select name="show5">` values (`1992–93` through `1999–00` Regular Season + 6 Playoff brackets; `1991–92` displays an honest retro note that boxscores were not recorded). Replace `onchange="document.scheduleForm.submit()"` with a zero-JS `<form method="GET" action="liveschedule.asp">` + `<input type="submit" value="Go">` button AND a compact retro season links bar.
- **Frozen ASP Forms (Other 6 Stat Pages, `mb_post.asp`, Fantasy BASH Login):** Preserve original 1990s form markup, strip `action` and inline `onchange` JS, add the HTML `disabled` attribute to all inactive `<select>`, `<input>`, and submit controls, and render a subtle retro inline note right beside the form (*"Archival snapshot — 1999–2000 view only; interactive ASP filters offline"* / *"Archival snapshot — Fantasy BASH login disabled"* / *"Read-only archive — posting disabled"*).

### 5. Asset Recovery, Missing Pages & Outbound Link Safety
- **Offline Wayback Recovery (All 8 Rendered/Restored Images):** A one-time prep script fetches raw original bytes (`id_` modifier, ≥1.5s spacing) for all **8 byte-verified HTTP 200 captures**: `ice.gif`, `bashlogomedium.gif`, `animgoallight.gif`, `animpuckinnet.gif`, `youtube.gif`, `pretending.jpg`, `cluepon.jpg`, and `skatebowl.com/smalllogo.jpg` (localized as `bash/jw/images/skatebowl_smalllogo.jpg`), bundling them directly into `data/3rdbase-archive.zip`.
- **Permanently Absent Images & External Embeds:** Substitute a clean retro `"Photo Not Archived"` placeholder SVG/GIF for the 2 unarchived Legends portraits (`b_cole.jpg`, `p_caicco.jpg`) and 4 `xxx.jpg` slots. Replace dead/hotlink-blocked third-party images and the YouTube `<iframe>` in `mb.asp`/`mb-a.asp` with clean inert placeholders / safe `_external` links so **zero external requests** leave the iframe.
- **Outbound External Links (Parent React `<Dialog>` — Zero Sandbox Relaxation):** Rewrite all external `http(s)://` `<a href>` links (e.g., `keelerkom.com`, `skatebowl.com`, `skatepro.com`, `sportability.com`, `titus.agnitio.net`) at prep time to `/3rdbase/raw/_external?id=<manifest-id>` (strictly allowlisted from a prep-generated manifest — zero open redirect). Keep `allow-popups` and `allow-top-navigation` completely **OFF** on the `<iframe>`:
  - The parent React shell intercepts clicks on `/3rdbase/raw/_external` (via delegated click listener on `iframe.contentDocument` PLUS an `onLoad` fallback that steps the iframe back if WebKit bypasses the listener), keeps the visitor on their current 1990s page, and opens a clean shadcn `<Dialog>` showing the original 1999 URL, a squatted-domain warning, a working `target="_blank" rel="noopener noreferrer"` button to the **1999 timestamp-pinned Wayback Machine capture** (`https://web.archive.org/web/1999/<url>`), and a `Copy URL` button.
  - Visiting `/3rdbase/raw/_external?id=<manifest-id>` directly outside the iframe still renders a clean standalone retro HTML fallback notice.
- **Missing Internal Targets (`GID=290`, `GID=416`, `9798Reg/`, `9798Playoffs/`, Fantasy weeks `LB=13/18/20`, `fb/new.asp`):** Return HTTP `404` with a clean retro in-frame archival card (*"This page was not captured in the 3rd Base archive"*, naming the requested path) and links back to `1999 Home` and `90s Stats Hub`.

### 6. Preprocessed Compressed Archive + Edge-Cached Route Handler
- Store the sanitized, UTF-8-normalized, Wayback-enriched archive as a single file at `data/3rdbase-archive.zip` (~3.4 MB, keeping git history clean and eliminating 1,122-file PR diff bloat).
- Serve all archive entries from `app/3rdbase/raw/[[...path]]/route.ts` (`runtime = 'nodejs'`) using a ~70-line **zero-dependency** ZIP Central Directory reader (`node:fs` + `node:zlib.inflateRawSync`), tracing `./data/3rdbase-archive.zip` via wildcard `outputFileTracingIncludes: { '/3rdbase/raw/**': ['./data/3rdbase-archive.zip'] }` in `next.config.mjs`.

---

## Product Decisions Summary

| # | Design Branch | Approved Decision |
| --- | --- | --- |
| **1** | Placement & Route | Dedicated `/3rdbase` route; linked from `/about` Quick Links (`sm:grid-cols-3`); `About` tab active in `SiteHeader`; no footer link; `ConditionalFooter` suppressed on `/3rdbase`. |
| **2** | Framing & Front Door | Always framed inside persistent `SiteHeader` + slim neutral toolbar (no raw fullscreen pop-out). Default landing page: John Wilson's 1999 Home (`bash/jw/index.html`). |
| **3** | Public Naming | `/about` card: `Blast from the Past · 1991–2000` / `1990s BASH Website (3rd Base)`; toolbar label: `1990s BASH Archive`. |
| **4** | Archive Sections & Orphans | **All 3 sections IN** (`bash/jw/`, `bash/`, `bash/fb/` Fantasy BASH read-only, plus both `mb.asp` & `mb-a.asp` verbatim read-only). Keep all 16 orphaned files (`.xlt`, `.docx`, `clarke.html`, old rulebooks, `mb-a.asp`) and surface via an `Extras` dropdown. |
| **5** | `bash/index.html` Commented Content | Vendor all **8** verified Wayback images; uncomment the 1998–99 headlines, trade blurbs (20/20 links intact), and animated goal-light/puck GIFs, explicitly flagged with a retro archival restoration note. |
| **6** | ASP Forms (Hybrid) | Wire `liveschedule.asp` via zero-JS `<form method="GET">` + `"Go"` button + season jump bar across all **14 Regular Season + Playoff** views (`1992–93`–`1999–00`). Add `disabled` attribute + inline archival note on the other 6 stat pages, `mb_post.asp`, and Fantasy BASH login. |
| **7** | Outbound External Links | Keep `allow-popups` OFF on `<iframe>`; intercept `/3rdbase/raw/_external?id=...` in the parent React shell to open a clean `<Dialog>` with squatted-domain caution + working new-tab **1999 Wayback Snapshot** button + Copy URL. |
| **8** | PII & Old Rulebooks | Clean silent PII removal (strip `mailto:` hrefs, populated email rows, IPv4 lines — zero `[redacted]` brackets; disclosed in `Info` popover + build-time zero-PII gate). Show subtle outer toolbar strip linking to `/rulebook` when viewing archived rule pages. |
| **9** | Mobile UX (`< 640px`) | Override root `maximumScale: 1` for pinch-zoom; single compact `Jump to...` dropdown + `Fit/100%` + `Copy` + `Info`; default `100%` pan; slim dismissible banner (*"Smartphones didn't exist in 1999 — this 3rd Base archive is best viewed on desktop."*). |
| **10** | Storage, Caching & SEO | Preprocessed `data/3rdbase-archive.zip` (~3.4 MB) served by zero-dependency ZIP reader + `Vercel-CDN-Cache-Control: public, s-maxage=31536000` + `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet` (never disallowed in `robots.txt`). |

---

## Scope (In / Out)

### In Scope
- `/3rdbase` page (`app/3rdbase/page.tsx` + `loading.tsx`), linked from `/about` Quick Links grid, highlighting `About` in `SiteHeader`, suppressing `SiteFooter`.
- All 3 archive sections (**1,122 files**): John Wilson's 1999 Site (`bash/jw/` + 39 images), Steve Paltiel's Historical Stats Site (`bash/` + 518 `GameStats.asp` + 271 `WhoIs.asp`), both Message Board snapshots (`mb.asp`, `mb-a.asp` read-only), 2000 Fantasy BASH (`bash/fb/` read-only), and 4 legacy downloadable files (`.xlt`, `.docx`).
- Offline prep script (`scripts/build-3rdbase-archive.ts`) handling 8-image Wayback vendoring, `windows-1252` → UTF-8 transcoding, `<basefont>` CSS polyfill, commented-headline restoration on `bash/index.html`, link/form rewriting, 14-view `liveschedule.asp` generation, silent PII scrubbing, and automated zero-PII / zero-script / zero-external-asset validation gate.
- Zero-dependency ZIP Route Handler (`/3rdbase/raw/[[...path]]`) with case-insensitive IIS lookup, query-parameter canonicalization, strict CSP, `X-Robots-Tag: noindex`, and Vercel Edge caching.
- Mobile viewport override (re-enabling pinch-to-zoom on `/3rdbase`), compact `Jump to...` selector, `Fit / 100%` toggle, and dismissible *"Smartphones didn't exist in 1999"* banner.

### Out of Scope
- Top-level header nav item, footer link, or raw unframed fullscreen pop-out mode.
- Connecting 1990s ASP stat forms (`liveteamstats.asp`, `customstats.asp`, etc.) to live Neon Postgres queries.
- Re-enabling live message-board posting, Fantasy BASH authentication, or any database writes.
- Cross-linking individual modern `/player/[slug]` or `/stats` pages into `/3rdbase` (deferred to a potential future enhancement).
- Attempting to recreate permanently uncaptured content (`GID=290`, `GID=416`, `9798Reg/`, `b_cole.jpg`, `p_caicco.jpg`, Fantasy weeks 13/18/20).
- Blocking `/3rdbase` in `robots.txt` (explicitly prohibited so crawlers observe `X-Robots-Tag: noindex`).

---

## User stories

1. **Discovering the 1990s site:** As a current BASH player visiting `/about`, I see the `Blast from the Past · 1991–2000` card for **1990s BASH Website (3rd Base)** alongside the Rulebook and How-To Guides, and clicking it lands me directly on John Wilson's 1999 BASH home page inside the framed archive shell.
2. **Exploring BASH lore, recaps & hidden gems:** As a league member inside `/3rdbase`, I can click original 1999 links, jump between major exhibits (`1999 Home`, `Legends`, `Champions`, `90s Stats`, `Fantasy BASH`, `Msg Board`), discover orphaned classics (`Clarke's Remarks`, `Ref Test`, `2016 Msg Board Archive`, `.xlt` scoring sheets) via `Extras`, and browse all 517 game recaps from `1992–93` through `1999–00` via `liveschedule.asp`'s working dropdown.
3. **Sharing a nostalgic deep link:** As a veteran player who finds a classic 1998 game recap (`GameStats.asp?GID=100`) or a teammate's `WhoIs.asp` bio, I can click `Copy` in the toolbar and paste `/3rdbase?p=bash%2FGameStats.asp%3FGID%3D100` in league chat so others land on that exact page.
4. **Natural browser navigation:** As a visitor clicking through 5 legacy pages inside `/3rdbase`, hitting Back once takes me back exactly one archive page (no double-Back clicks).
5. **Browsing on a phone:** As a player on mobile opening `/3rdbase`, a cheeky dismissible banner lets me know *"Smartphones didn't exist in 1999 — best viewed on desktop"*, the toolbar collapses cleanly to a `Jump to...` dropdown, and I can read at `100%` pan, pinch-zoom freely, or tap `Fit` to preview the full 90s layout without double scrollbars.
6. **Safe external links, downloads & rulebook clarity:** Clicking a defunct 1999 sponsor link opens a modern modal with a working new-tab **1999 Wayback Snapshot** link while keeping my place in the archive; clicking a `.xlt` spreadsheet downloads cleanly without blanking the frame; and viewing old 1999/2002 rules surfaces a quiet outer-toolbar link to the current `/rulebook`.

---

## Functional requirements

- **FR-1 — Placement & Navigation:**
  - Add `/3rdbase` card to `app/about/page.tsx:45-68` Quick Links grid (`sm:grid-cols-3`): eyebrow `Blast from the Past · 1991–2000`, title `1990s BASH Website (3rd Base)`.
  - Update `components/site-header.tsx:78` so `pathname === "/3rdbase"` keeps `"About"` active.
  - Update `components/conditional-footer.tsx:13` to return `null` on `pathname === "/3rdbase" || pathname.startsWith("/3rdbase/")`.
- **FR-2 — Framed Archive Shell & Dynamic Viewport Height:**
  - Render the slim (~40px) neutral **1990s BASH Archive** toolbar beneath `SiteHeader` (and `SiteBanner` when active).
  - Desktop (`>= 640px`): 6 exhibit pills (`1999 Home`, `Legends`, `Champions`, `90s Stats`, `Fantasy BASH`, `Msg Board`), `Extras` dropdown (orphaned pages & legacy downloads), truncated legacy URL display (`www.3rdbase.com/...`), `Copy` button (with Sonner toast), and `Info` popover.
  - Mobile (`< 640px`): slim dismissible banner (*"Smartphones didn't exist in 1999 — this 3rd Base archive is best viewed on desktop."*), plus a single compact toolbar row with `Jump to...` dropdown (combining the 6 exhibits + Extras), `Fit / 100%` toggle, `Copy`, and `Info`.
  - Contextual rulebook strip: whenever the active inner path is an archived rule/ref document (`rules.asp`, `cheatsheet.htm`, `penaltyChart.htm`, `bash rulebook.{htm,txt}`, `reftest*.htm`), show a slim outer bar (*"Viewing archived rules — Current Official Rulebook →"* linking to `/rulebook`).
  - Size the iframe wrapper dynamically (`flex-1 min-h-0` inside a viewport-locked container accounting for dynamic `SiteBanner` show/dismiss) so only the inner `<iframe>` scrolls with zero double scrollbars.
- **FR-3 — Deep-Linking & Single-Click History Sync:**
  - Validate `?p=` on `/3rdbase` against an allowlisted archive path check (defaulting to `bash/jw/index.html` if absent/invalid; rejecting protocol-relative URLs and `..` segments).
  - On iframe `onLoad`, read the resolved inner path + query from `iframe.contentWindow.location`, update the legacy URL display & rulebook-strip state, and call `window.history.replaceState` to sync `?p=` without pushing duplicate history entries.
- **FR-4 — Mobile Viewport & Scaling:**
  - Export route-level `viewport` on `app/3rdbase/page.tsx` (omitting `maximumScale: 1`) so native mobile pinch-to-zoom works.
  - Default mobile view to **`100%`** (native readable text + horizontal pan); `Fit` toggle scales wide `1100px` tables to fit viewport width.
- **FR-5 — Archive Serving & Canonicalization (`/3rdbase/raw/[[...path]]`):**
  - Serve all preprocessed files from `data/3rdbase-archive.zip` with case-insensitive path & whitelisted query-param matching (`GID`, `PID`, `show5`, `LB`, `Week`, `Entry`, `id`).
  - Issue `308 Permanent Redirect` for non-canonical casing, missing trailing slashes on directory roots (`/3rdbase/raw/bash` → `/3rdbase/raw/bash/`), or stripped unknown query parameters (`utm_*`).
- **FR-6 — Hybrid `liveschedule.asp` Multi-Season & Playoff Index:**
  - Generate authentic 1990s schedule HTML views for all **14 original `show5` options** (8 Regular Seasons `1992–93` through `1999–00` + 6 Playoff brackets `92–93`, `93–94`, `94–95`, `95–96`, `96–97`, `98–99`) by parsing all 517 valid `GameStats.asp` files and pairing exact dates from `WhoIs.asp` (`1991–92` renders an honest no-boxscores archival note).
  - Support `GET /3rdbase/raw/bash/liveschedule.asp?show5=<id>` via an explicit `<input type="submit" value="Go">` button beside the `<select>` AND a compact retro season links bar (zero JS).
- **FR-7 — Disabled Read-Only Forms:**
  - Strip live `action` targets and inline `onchange` JS on the other 6 ASP stat pages (`liveteamstats.asp`, `customstats.asp`, `customStatsCumulative.asp`, `customgoalstats.asp`, `customgoalStatsCumulative.asp`, `liveroster.asp`), `bash/jw/mb_post.asp`, and `bash/fb/{index.html,default.asp}`.
  - Add HTML `disabled` attributes to inactive `<select>`, `<input>`, and submit controls, accompanied by a subtle retro inline note right beside each form.
- **FR-8 — Asset Recovery, Commented Headlines & Visual Fidelity:**
  - Vendor all **8** verified Wayback images (`ice.gif`, `bashlogomedium.gif`, `animgoallight.gif`, `animpuckinnet.gif`, `youtube.gif`, `pretending.jpg`, `cluepon.jpg`, localized `skatebowl_smalllogo.jpg`).
  - Uncomment the 1998–99 headlines, trade blurbs (20/20 verified links), and animated goal-light/puck GIFs in `bash/index.html`, clearly flagged with a retro archival restoration note.
  - Substitute clean retro `"Photo Not Archived"` placeholders for `b_cole.jpg`, `p_caicco.jpg`, and `xxx.jpg`; replace third-party hotlinks & YouTube `<iframe>` in `mb.asp`/`mb-a.asp` with local placeholders / `_external` links.
  - Transcode all HTML/ASP/txt from `windows-1252` → UTF-8 (fixing the 7 confirmed non-UTF-8 files), inject `<meta charset="utf-8">`, preserve Quirks Mode (no `<!DOCTYPE>`), and inject a minimal `<basefont>` CSS polyfill.
- **FR-9 — External Link Modal & Missing-Page Tombstones:**
  - Rewrite all outbound external `http(s)://` links to `/3rdbase/raw/_external?id=<manifest-id>` (allowlisted manifest only; zero open redirect).
  - Parent shell intercepts clicks (and falls back on `onLoad` stepping iframe back) to open a shadcn `<Dialog>` with the original 1999 URL, squatted-domain caution, a working new-tab **View 1999 Wayback Snapshot** link (`https://web.archive.org/web/1999/<url>`), and `Copy URL`, keeping the user on their current 90s page. Direct visits to `/3rdbase/raw/_external?id=...` serve a standalone retro HTML notice.
  - Return a styled in-frame HTTP `404` archival tombstone for missing internal captures (`GID=290`, `GID=416`, `9798Reg/`, `9798Playoffs/`, `LB=13/18/20`, `fb/new.asp`) with links back to `1999 Home` and `90s Stats Hub`.
- **FR-10 — Silent Build-Time PII Redaction & Validation Gate:**
  - Cleanly remove all personal emails & `mailto:` attributes across all 49 `WhoIs.asp` files (omitting the email table row cleanly), 7 `contacts.html` entries (unwrapping `<a>` around bold names), footers, and HTML comments — with zero `[redacted]` text clutter.
  - Cleanly remove all 74 `IP: x.x.x.x` lines from `mb.asp` and `mb-a.asp`.
  - Scrub author/email properties from `BASH Rulebook 2014.docx` (`docProps/core.xml`) and run a one-time `oletools`/`olevba` audit on the 3 `.xlt` binaries confirming zero VBA/XLM macros.
  - Enforce an automated prep-script + Vitest validation gate that **fails** if any email regex, `mailto:`, or `IP:` IPv4 pattern survives in the built archive.
- **FR-11 — Legacy Binary Downloads:**
  - Serve `.xlt` and `.docx` files with `Content-Disposition: attachment; filename="<allowlisted-name>"`, strict MIME types (`application/vnd.ms-excel` / `application/vnd.openxmlformats-officedocument.wordprocessingml.document`), and `X-Content-Type-Options: nosniff`. Include a brief note in the `Info` popover regarding Microsoft Office Protected View warnings on legacy `.xlt` files.

---

## Non-functional requirements

- **Security & Isolation:**
  - `<iframe>` MUST use `sandbox="allow-same-origin allow-forms allow-downloads"` — explicitly **omitting** `allow-scripts`, `allow-top-navigation`, `allow-top-navigation-by-user-activation`, `allow-popups`, and `allow-modals`.
  - Every HTML response from `/3rdbase/raw/**` MUST emit:
    - `Content-Security-Policy: default-src 'none'; script-src 'none'; object-src 'none'; base-uri 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; media-src 'self'; frame-src 'self'; frame-ancestors 'self'; form-action 'none'` (relaxing `form-action` to `'/3rdbase/raw/bash/liveschedule.asp'` **only** on `liveschedule.asp`)
    - `X-Content-Type-Options: nosniff`
    - `X-Frame-Options: SAMEORIGIN`
    - `Referrer-Policy: no-referrer`
  - Every downloadable binary response MUST emit `Content-Security-Policy: default-src 'none'; sandbox` and `X-Content-Type-Options: nosniff`.
  - Prep script strips `<script>`, `on*=` attributes, `javascript:` URIs, `<meta http-equiv="refresh">`, `<object>`, `<embed>`, and `<applet>` as Layer 1 defense-in-depth.
  - Strict in-memory `Map` lookup eliminates Zip Slip / path traversal; `zlib.inflateRawSync` enforces `maxOutputLength` (5 MB).
- **Performance & Vercel Caching:**
  - Zero-dependency ZIP Central Directory reader parses `data/3rdbase-archive.zip` (~3.4 MB resident `Buffer`) once per serverless cold start (~1 ms parse, O(1) lookups).
  - Route Handler MUST NOT call `cookies()` or emit `Vary: Cookie`.
  - `200 OK` headers: `Cache-Control: public, max-age=3600, stale-while-revalidate=86400` + `Vercel-CDN-Cache-Control: public, s-maxage=31536000` (auto-invalidated on Vercel redeploy). `404` headers: `Cache-Control: public, max-age=60` + `Vercel-CDN-Cache-Control: public, s-maxage=300`.
  - Target edge-cached TTFB: `< 100 ms`.
- **SEO & Search-Index Isolation:**
  - Export `robots: { index: false, follow: false }` in `app/3rdbase/page.tsx` metadata.
  - Emit `X-Robots-Tag: noindex, nofollow, noarchive, nosnippet` (explicitly omitting `indexifembedded`) on **all** `/3rdbase/raw/**` responses (HTML, images, binaries, 404s).
  - Do **not** add `/3rdbase` to `robots.txt` disallow rules; exclude `/3rdbase` from sitemaps and `app/llms.txt/route.ts`.
- **Accessibility & Style Guide:**
  - Toolbar controls, dropdowns, and dialogs use accessible shadcn/Radix primitives, keyboard navigation, and neutral theme tokens (`AGENTS.md:31-33`).
  - `<iframe>` carries `title="1990s Bay Area Street Hockey 3rd Base Archive"`.

---

## Success metrics

- **Visual & Archival Fidelity:** 100% of in-scope pages render without Tailwind CSS collision, mojibake (`U+FFFD`), or broken local images (all 39 original images + all 8 Wayback-recovered images return HTTP 200; the 2 permanently lost portraits display intentional retro placeholders).
- **Recap & Orphan Unlock Rate:** All **517 valid 1992–2000 game recaps** are directly browsable across all 14 `liveschedule.asp` Regular Season + Playoff schedules (up from 59 in the raw static scrape), and all orphaned classics (`clarke.html`, `mb-a.asp`, legacy rulebooks, `.xlt` templates) are 1 click away in `Extras`.
- **Security & Privacy Compliance:** `0` surviving email addresses, `mailto:` hrefs, IPv4 addresses, `<script>` tags, or external `http(s)://` subresource requests verified by automated tests against `data/3rdbase-archive.zip`.
- **Organic Engagement:** Track `/3rdbase` visits and shared `?p=` deep-link opens via existing `@vercel/analytics` during BASH's 35th anniversary season.

---

## Risks & mitigations

| Risk | Severity | Mitigation |
| --- | --- | --- |
| **Same-origin XSS → `admin_session` cookie abuse** | High | Strip all scripts/handlers at prep time + omit `allow-scripts` from `<iframe>` + enforce `script-src 'none'` & `form-action` scoping via HTTP CSP on every raw response. |
| **Expired 1990s external links resolving to squatted spam/malware sites** | High | Rewrite all external `<a href>` links to allowlisted `/3rdbase/raw/_external?id=...`, intercepted by parent React `<Dialog>` offering a 1999 timestamp-pinned Wayback lookup while keeping `allow-popups` OFF on the iframe. |
| **Vercel serverless `ENOENT` on `data/3rdbase-archive.zip`** | Medium | Use wildcard glob `'/3rdbase/raw/**': ['./data/3rdbase-archive.zip']` (never `[...path]`) in `next.config.mjs` `outputFileTracingIncludes` and verify `.nft.json` output during `pnpm build`. |
| **Legacy `.xlt` Excel macros or embedded Office PII** | Medium | Run one-time `oletools`/`olevba` audit before bundling; scrub `.docx` `core.xml` metadata; serve with `Content-Disposition: attachment`, `nosniff`, and an `Info` popover Protected View note. |
| **Mobile `1100×800` readability, `SiteBanner` height drift & double-Back bug** | Medium | Override `maximumScale: 1` on `/3rdbase`, suppress `SiteFooter`, use flex viewport lock resilient to `SiteBanner` toggle, provide mobile `Jump to...` + `Fit/100%` + dismissible 1999 desktop notice, and sync `?p=` strictly via `history.replaceState`. |
| **PII / takedown request from an archived 1990s member** | Low | Silently strip all emails & IPs before launch, emit `X-Robots-Tag: noindex`, and list `sf.bash.hockey@gmail.com` in the `Info` popover for rapid re-build redaction. |

---

## Implementation hints

### Key Files to Create / Modify (in `.worktrees/blast_from_the_past`)
- **Offline Archive Prep Pipeline:**
  - `scripts/build-3rdbase-archive.ts` — Deterministic script reading `www.3rdbase.com.zip`, fetching the 8 verified Wayback images (rate-limited ≥1.5s, cached locally), transcoding `windows-1252` → UTF-8, injecting `<basefont>` CSS polyfill, uncommenting + flagging the 1998–99 headlines & animated GIFs in `bash/index.html`, rewriting relative/case-inconsistent links + allowlisted `_external?id=` links + `disabled` read-only forms, generating all 14 `liveschedule.asp` Regular Season + Playoff views from `GameStats.asp` + `WhoIs.asp` dates, silently scrubbing PII, running the zero-PII/zero-script/zero-external-asset gate, and writing `data/3rdbase-archive.zip`.
  - `data/3rdbase-archive.zip` — Preprocessed, self-contained archive bundle (~3.4 MB).
- **Server-Side Archive Reader & Route Handler:**
  - `lib/thirdbase-zip.ts` — ~70-line zero-dependency ZIP Central Directory reader (`node:fs` + `node:zlib.inflateRawSync`, module-scoped `Buffer` + lowercase `Map`, `maxOutputLength` guard).
  - `app/3rdbase/raw/[[...path]]/route.ts` — `runtime = 'nodejs'` Route Handler resolving normalized paths/query params, `_external` manifest lookup, `liveschedule.asp?show5=...`, `308` canonical redirects, `404` archival tombstones, strict CSP, `X-Robots-Tag`, and `Vercel-CDN-Cache-Control`.
- **UI Shell & Navigation Integration:**
  - `app/3rdbase/page.tsx` + `app/3rdbase/loading.tsx` — Server Component (`robots: { index: false, follow: false }`, pinch-zoom `viewport` override) rendering `<ThirdBaseTimeMachine initialPath={...} />`.
  - `components/thirdbase-time-machine.tsx` — Client Component implementing the desktop pills + `Extras` dropdown, mobile `Jump to...` dropdown + dismissible *"Smartphones didn't exist in 1999"* banner + `Fit/100%` toggle, contextual archived-rules strip, `Copy` button, `Info` popover, external-link `<Dialog>` interceptor, and `onLoad` `history.replaceState` URL sync.
  - `app/about/page.tsx` — Add 3rd Quick Link card (`Blast from the Past · 1991–2000` → `1990s BASH Website (3rd Base)` → `/3rdbase`).
  - `components/site-header.tsx` — Add `"/3rdbase"` to the `"about"` active-tab match (`line 78`).
  - `components/conditional-footer.tsx` — Hide `SiteFooter` when `pathname === "/3rdbase" || pathname.startsWith("/3rdbase/")`.
  - `next.config.mjs` — Add `'/3rdbase/raw/**': ['./data/3rdbase-archive.zip']` under `outputFileTracingIncludes`.

### Verification Checklist
- [ ] Unit tests (`tests/thirdbase-zip.test.ts` & `tests/thirdbase-route.test.ts`): Central Directory lookup, case-insensitive IIS resolution, `308` canonicalization, all 14 `liveschedule.asp?show5=` schedules, `_external` manifest allowlist (rejecting arbitrary URLs), CSP/sandbox/`X-Robots-Tag`/`Cache-Control` headers, binary `Content-Disposition: attachment`, and **zero-PII / zero-script / zero-external-image** assertions across every entry in `data/3rdbase-archive.zip`.
- [ ] Component tests (`tests/site-header.test.tsx`, `tests/thirdbase-shell.test.tsx`): `About` active state on `/3rdbase`, `ConditionalFooter` suppressed on `/3rdbase`, `replaceState` URL sync, `?p=` traversal rejection, external-link `<Dialog>` interception, contextual archived-rules strip, and mobile dismissible 1999 banner.
- [ ] Build & trace check: `pnpm lint`, `pnpm test:run`, `pnpm build`, and verify `.next/server/app/3rdbase/raw/[[...path]]/route.js.nft.json` includes `data/3rdbase-archive.zip`.
- [ ] Manual browser check (desktop & mobile): verify `1999 Home` (with recovered `skatebowl` logo), `90s Stats` (with recovered `ice.gif`, `bashlogomedium.gif`, flagged 1998–99 headlines + animated goal-light/puck GIFs), `liveschedule.asp` switching across all 14 Regular Season + Playoff options, `Fantasy BASH`, `Extras` dropdown (`Clarke's Remarks`, `2016 Msg Board`, `.xlt` download), single-click Back navigation, external-link Wayback modal, and mobile `Jump to...` + `Fit/100%` + pinch-zoom + dismissible 1999 banner.

---

## Open questions

None — all product, content, security, privacy, and UX branches were resolved during design review. *(Optional post-launch marketing idea: commissioners can run a temporary Site Banner via `/admin/banners` announcing the 1990s BASH Website archive for the 35th anniversary with zero code changes.)*

---

## Sources & references

### Codebase & Source Archive
- Local archive zip (matches `https://github.com/kaylesworth/bash-scraper/blob/main/www.3rdbase.com.zip`, SHA `d6414b2`): `/Users/christorres/Desktop/bash-scraper/www.3rdbase.com.zip`
- Repo surfaces: `app/about/page.tsx:45-68`, `app/layout.tsx:37-65`, `components/site-header.tsx:10-15,74-81`, `components/conditional-footer.tsx:11-15`, `next.config.mjs:1-21`, `public/mobile/{privacy,support}.html`, `app/llms.txt/route.ts`

### Verified Wayback Machine CDX Raw Captures (`id_` modifier)
- `ice.gif`: `https://web.archive.org/web/20110906131627id_/http://www.3rdbase.com/bash/images/ice.gif`
- `bashlogomedium.gif`: `https://web.archive.org/web/20020330180157id_/http://3rdbase.com:80/bash/images/bashlogomedium.gif`
- `animgoallight.gif`: `https://web.archive.org/web/20020330175800id_/http://3rdbase.com:80/bash/images/animgoallight.gif`
- `animpuckinnet.gif`: `https://web.archive.org/web/20021005073031id_/http://3rdbase.com:80/bash/images/animpuckinnet.gif`
- `youtube.gif`: `https://web.archive.org/web/20110707063701id_/http://www.3rdbase.com/bash/images/youtube.gif`
- `pretending.jpg`: `https://web.archive.org/web/20110707063652id_/http://www.3rdbase.com/bash/images/pretending.jpg`
- `cluepon.jpg`: `https://web.archive.org/web/20110707064020id_/http://www.3rdbase.com/bash/images/cluepon.jpg`
- `skatebowl.com/smalllogo.jpg`: `https://web.archive.org/web/20050204222155id_/http://www.skatebowl.com:80/smalllogo.jpg`

### External Technical, UX & Compliance References
- MDN `<iframe>` `sandbox` & `allow-same-origin` security warning: https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/iframe#sandbox
- MDN CSP `form-action` & OWASP HTTP Headers: https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/form-action · https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html
- Vercel Edge CDN Cache, `Vercel-CDN-Cache-Control`, & Function Limits: https://vercel.com/docs/cdn-cache · https://vercel.com/docs/headers/cache-control-headers · https://vercel.com/docs/functions/limitations
- Next.js `outputFileTracingIncludes` caveats: https://nextjs.org/docs/app/api-reference/config/next-config-js/output#caveats
- Node.js `zlib.inflateRawSync` & PKWARE ZIP APPNOTE: https://nodejs.org/api/zlib.html#zlibinflaterawsyncbuffer-options · https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT
- Google Search Central `X-Robots-Tag` & `noindex` vs. `robots.txt`: https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag · https://developers.google.com/search/docs/crawling-indexing/block-indexing
- WHATWG HTML Living Standard (Joint Session History, Obsolete `<basefont>`, Quirks Mode, Encoding): https://html.spec.whatwg.org/multipage/browsing-the-web.html · https://html.spec.whatwg.org/multipage/obsolete.html · https://quirks.spec.whatwg.org/ · https://encoding.spec.whatwg.org/
- Web Archive UX Precedent (ReplayWeb.page, Arquivo.pt ReplayBar, Harvard LIL / Perma.cc, Memento Robust Links): https://replayweb.page/docs/embedding/ · https://netpreserveblog.wordpress.com/2016/10/18/is-my-web-archive-usable/ · https://lil.law.harvard.edu/blog/2022/09/15/web-archiving-opportunities-and-challenges-of-client-side-playback/ · https://mementoweb.org/tools/robust-links/
- W3C Mixed Content Level 2 & Safari 18 Autoupgrade: https://www.w3.org/TR/mixed-content/ · https://webkit.org/blog/15865/webkit-features-in-safari-18-0/
- Microsoft 365 Macro Blocking (Mark of the Web) & `oletools`: https://learn.microsoft.com/en-us/microsoft-365-apps/security/internet-macros-blocked · https://github.com/decalage2/oletools
- California CCPA/CPRA Personal Information Definition (Emails & IP Addresses): https://oag.ca.gov/privacy/ccpa
