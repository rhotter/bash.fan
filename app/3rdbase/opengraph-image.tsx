import { ImageResponse } from "next/og"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { ogSize } from "@/lib/og-image"

export const size = ogSize
export const contentType = "image/png"
export const alt = "BASH Circa 1999 — Bay Area Street Hockey"

function getRetroBashLogoDataUri(): string {
  const logoPath = join(process.cwd(), "public", "images", "3rdbase-bash-logo.png")
  const data = readFileSync(logoPath)
  return `data:image/png;base64,${data.toString("base64")}`
}

export default function OGImage() {
  const logoSrc = getRetroBashLogoDataUri()

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: "#ffffff",
        }}
      >
        {/* 493x256 source aspect ratio (~1.926:1) scaled cleanly to 920x478 */}
        <img src={logoSrc} width={920} height={478} alt={alt} />
      </div>
    ),
    { ...ogSize },
  )
}
