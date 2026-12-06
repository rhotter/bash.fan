---
name: bash-visual-recap
description: >-
  Start a local BASH Next.js server, capture desktop and mobile screenshots
  (including interactive overlays, tabs, and full-page views) via headless Chrome CDP,
  visually inspect every image for UI polish issues, and present an interactive
  carousel recap artifact. Use whenever the user asks for screenshots, a visual
  preview, UI QA, or a visual walkthrough of changes in the BASH repository.
---

# BASH Visual Recap & Screenshot Workflow

Capture crisp desktop and mobile screenshots of BASH pages and interactive states (dialogs, sheets, tabs, accordions) using the bundled zero-dependency headless Chrome CDP script, inspect them for visual regressions, and deliver a carousel walkthrough artifact.

## Prerequisites & Conventions

- **Dedicated port:** Always use a non-default port such as `3099` (never `3000`) so you don't collide with an existing `pnpm dev` session.
- **Network / Sandbox:** Both the Next.js server (Google Fonts `Inter`/`JetBrains Mono` in `app/layout.tsx` + Neon Dev DB) and headless Chrome CDP (`127.0.0.1` loopback) require network access (`BypassSandbox: true`). Try sandboxed first only if required by environment rules, then elevate the specific network command cleanly.
- **Avoid Turbopack for dev screenshots:** Use `next dev --webpack` (matching `package.json`'s `next build --webpack`) — Turbopack can panic when dynamically compiling temporary routes.
- **Artifact paths:** Save all PNGs directly in the conversation's artifact directory (`<appDataDir>/brain/<conversation-id>/`) so Markdown image embeds work without copying files. Put temporary JSON manifests in `<appDataDir>/brain/<conversation-id>/scratch/`.

---

## Step 1: Choose & Start the Local Server

Pick the mode that fits the task:

- **Production build already fresh & live routes work as-is** (cleanest — hides the Next.js dev badge):
  ```bash
  pnpm exec next start -p 3099
  ```
- **Iterating on UI polish or using a temporary preview harness:**
  ```bash
  pnpm exec next dev --webpack -p 3099
  ```

Run the server as a background daemon (`IsDaemon: true`, `WaitMsBeforeAsync: 4000`) and record its `TaskId` so you can stop it during cleanup.

## Step 2: Verify Target Routes (and Handle Missing Dev DB Tables or Auth)

Before capturing, probe the target routes with `curl` (or check the first screenshot + server log):

```bash
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:3099/<route>
```

Check the server daemon logs (`manage_task` `status`) if a page renders `"This page couldn't load. Please try again."`:

- **Never mutate the shared Neon Dev DB** just to take screenshots.
- If a route depends on undeployed DB tables (e.g., `relation "..." does not exist`), secret tokens (e.g., `/fantasy/m/[token]`), admin auth, or seeded fixtures, create a **temporary preview route** at `app/visual-preview/page.tsx` (do not prefix with `_`, which Next.js excludes from routing):
  - Import the real production components (`FantasyStandingsView`, `ManagerPanel`, `PlayoffOddsView`, etc.) so styling, fonts, `SiteHeader`, and interactive behavior are 100% authentic.
  - Use real BASH team slugs from `lib/team-logos.ts` (e.g., `seals`, `yetis`, `loons`, `rink-rats`, `landsharks`, `reign`, `regretzkys`) so team badges and optimized logos render crisply.
  - Support `?view=...` query params to switch between states from one temporary file.
  - Mention clearly in the recap artifact when sample fixture data was used.

## Step 3: Write a Shot Manifest & Capture Screenshots

Create a JSON shot manifest in `<appDataDir>/brain/<conversation-id>/scratch/shots.json`:

```json
[
  {
    "url": "/fantasy",
    "out": "01-desktop-entry.png",
    "viewport": { "width": 1280, "height": 900 },
    "waitForText": "Fantasy"
  },
  {
    "url": "/fantasy",
    "out": "02-overlay-desktop.png",
    "viewport": { "width": 1280, "height": 900 },
    "waitForText": "How it works",
    "actions": [
      { "clickText": "How it works" },
      { "clickText": "Pick'em", "scope": "[data-slot=\"sheet-content\"]" }
    ]
  },
  {
    "url": "/fantasy/how-to",
    "out": "03-full-page.png",
    "viewport": { "width": 1280, "height": 900 },
    "waitForText": "How BASH Fantasy works",
    "fullPage": true
  },
  {
    "url": "/fantasy?tab=pickem",
    "out": "04-mobile-overlay.png",
    "viewport": { "width": 390, "height": 844, "mobile": true },
    "waitForText": "How it works",
    "actions": [
      { "clickText": "How it works" }
    ]
  }
]
```

Run the bundled CDP capture helper [capture.mjs](./scripts/capture.mjs):

```bash
node .agents/skills/bash-visual-recap/scripts/capture.mjs \
  --base-url http://localhost:3099 \
  --out-dir <appDataDir>/brain/<conversation-id> \
  --config <appDataDir>/brain/<conversation-id>/scratch/shots.json
```

### Supported Shot Manifest Fields

| Field | Required | Description |
| :--- | :--- | :--- |
| `url` | Yes | Relative path (`/fantasy`) or full URL. |
| `out` | Yes | Output PNG filename written inside `--out-dir`. |
| `viewport` | No | `{ width, height, mobile?, scale? }` (defaults to `1280×900`, `scale: 2`). |
| `waitForText` | No | Waits up to 15s until `document.body.textContent` includes this substring. |
| `waitForSelector` | No | Waits up to 15s until `document.querySelector(selector)` exists. |
| `fullPage` | No | Captures full document height (capped by `maxHeight`, default `4200px`). |
| `actions` | No | Ordered steps run after load: `{ clickText, scope?, exact? }`, `{ clickSelector }`, `{ scrollTo: y }`, `{ waitMs }`. `clickText` dispatches `mousedown` + `click` so Radix Tabs and Dialogs/Sheets trigger reliably. |

## Step 4: Visual QA Pass (Mandatory)

Inspect **every** captured PNG with `read_file` before sharing with the user. Check for:

- Error states (`"This page couldn't load"`, broken images, missing team logos).
- Layout issues (stretched flex items or `TabsList` tracks, clipped text, cramped spacing).
- Mobile (`390×844`) horizontal overflow, sticky bar overlap, or unreadable tables.
- Style Guide adherence (`AGENTS.md`: neutral theme tokens for informational UI, `text-primary` reserved for CTAs, no all-caps titles).

If you catch a visual issue:
1. Fix the component.
2. Re-run [capture.mjs](./scripts/capture.mjs) to refresh the affected screenshots.
3. Re-inspect the updated PNG with `read_file`.
4. Re-run `pnpm lint`, `pnpm typecheck`, and relevant Vitest tests.

## Step 5: Publish the Visual Recap Artifact

Write a user-facing Markdown artifact (`<feature>-visual-recap.md`, `UserFacing: true`, `RequestFeedback: false`) in `<appDataDir>/brain/<conversation-id>/`:

- Group screenshots into logical sections (e.g., **1. Entry Points**, **2. In-Context Overlays (Desktop & Mobile)**, **3. Full Pages**).
- Use ````carousel` blocks with `<!-- slide -->` separators and descriptive alt captions pointing to each PNG's absolute path inside the artifact directory.
- In your final chat reply, link to the artifact without re-summarizing its slides, and call out any visual fixes made or DB/env notes discovered.

## Step 6: Mandatory Cleanup

Before finishing, always clean up all temporary preview state:

1. Stop the background Next.js server daemon (`manage_task` `kill`).
2. Delete any temporary preview route and stale dev types:
   ```bash
   rm -rf app/visual-preview .next/dev/types
   ```
3. Verify `git status -sb` shows no leftover temporary files.
