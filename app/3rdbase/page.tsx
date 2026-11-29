import type { Metadata, Viewport } from "next"
import { ThirdBaseTimeMachine } from "@/components/thirdbase-time-machine"
import { sanitizeArchiveDeepLink } from "@/lib/thirdbase-constants"

export const metadata: Metadata = {
  title: "1990s BASH Website (3rd Base)",
  description:
    "Step back into 1990s Bay Area Street Hockey — a preserved archival snapshot of the original 3rd Base BASH website (1991–2000).",
  robots: {
    index: false,
    follow: false,
  },
}

// Explicitly override root layout's `maximumScale: 1` (Next.js mergeViewport only
// overwrites own keys present in the child viewport object) so mobile visitors can
// pinch-zoom fixed-width 1990s tables and game summaries freely.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: undefined,
  themeColor: "#f8f9fc",
}

export default async function ThirdBasePage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string | string[] }>
}) {
  const params = await searchParams
  const rawParam = Array.isArray(params.p) ? params.p[0] : params.p
  const initialPath = sanitizeArchiveDeepLink(rawParam)

  return <ThirdBaseTimeMachine initialPath={initialPath} />
}
