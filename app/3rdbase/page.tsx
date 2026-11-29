import type { Metadata, Viewport } from "next"
import { ThirdBaseTimeMachine } from "@/components/thirdbase-time-machine"
import { sanitizeArchiveDeepLink } from "@/lib/thirdbase-constants"

const THIRDBASE_TITLE = "BASH Circa 1999 (3rd Base)"
const THIRDBASE_DESCRIPTION =
  "Step back into 1990s Bay Area Street Hockey — a preserved archival snapshot of the original 3rd Base BASH website (1991–2000)."

export const metadata: Metadata = {
  title: THIRDBASE_TITLE,
  description: THIRDBASE_DESCRIPTION,
  openGraph: {
    title: THIRDBASE_TITLE,
    description: THIRDBASE_DESCRIPTION,
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: THIRDBASE_TITLE,
    description: THIRDBASE_DESCRIPTION,
  },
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
