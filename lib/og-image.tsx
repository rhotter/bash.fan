import { ImageResponse } from 'next/og'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { deflateSync, inflateSync } from 'node:zlib'
import { getTeamLogoUrl } from './team-logos'
import { getTeamLogoColor } from './team-logo-colors'
import { getTeamChartColor, resolveTeamColor } from './chart-colors'
import {
  annularSectorPath,
  computeLabelPlacement,
  computeRingRadii,
  computeWheelTeamOrder,
  formatWheelSlicePct,
  getRingSliceColors,
  polarToCartesian,
  resolveLogoAngles,
} from './playoff-wheel-geometry'
import type { BracketRoundColumn, BracketSeries, SeriesSide } from './playoff-bracket-utils'
import type { PlayoffOddsSnapshot } from './playoff-odds-types'

export const ogSize = { width: 1200, height: 630 }

function readImageBase64(relativePath: string): string | null {
  const fullPath = join(process.cwd(), 'public', relativePath)
  if (!existsSync(fullPath)) return null
  const data = readFileSync(fullPath)
  const ext = relativePath.split('.').pop()?.toLowerCase()
  const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'gif' ? 'image/gif' : 'image/png'
  return `data:${mime};base64,${data.toString('base64')}`
}

function getTeamLogoBase64(teamSlug: string): string | null {
  const url = getTeamLogoUrl(teamSlug)
  if (!url) return null
  return readImageBase64(url)
}

const bashLogoBase64 = () => readImageBase64('logo.png')!

function BashWatermark() {
  return (
    <div
      style={{
        position: 'absolute',
        bottom: 24,
        right: 32,
        display: 'flex',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <div style={{ fontSize: 20, fontWeight: 600, color: '#999' }}>www.bayareastreethockey.com</div>
      <img src={bashLogoBase64()} width={36} height={36} alt="" />
    </div>
  )
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0)
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crc])
}

/**
 * Decodes 4-bit indexed `public/logo.png` and un-premultiplies outer white-matted
 * anti-aliasing into clean 8-bit RGBA alpha while filling the interior ring with
 * solid #FAF8F5 so the crest stays sharp on dark backgrounds.
 */
function readCleanBashLogoBase64(): string {
  const fullPath = join(process.cwd(), 'public', 'logo.png')
  const buf = readFileSync(fullPath)
  const pngSig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  if (buf.length < 24 || !buf.subarray(0, 8).equals(pngSig)) {
    return `data:image/png;base64,${buf.toString('base64')}`
  }

  let pos = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  const idats: Buffer[] = []
  const plte: Array<[number, number, number]> = []
  let trns: number[] = []

  while (pos + 12 <= buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.subarray(pos + 4, pos + 8).toString('ascii')
    const data = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
    } else if (type === 'IDAT') {
      idats.push(data)
    } else if (type === 'PLTE') {
      for (let j = 0; j + 2 < data.length; j += 3) {
        plte.push([data[j], data[j + 1], data[j + 2]])
      }
    } else if (type === 'tRNS') {
      trns = [...data]
    }
    pos += 12 + len
  }

  if (bitDepth !== 4 || colorType !== 3 || width === 0 || height === 0 || plte.length === 0) {
    return `data:image/png;base64,${buf.toString('base64')}`
  }

  const raw = inflateSync(Buffer.concat(idats))
  const stride = Math.ceil((width * bitDepth) / 8)
  const idxGrid = Array.from({ length: height }, () => new Uint8Array(width))
  let rpos = 0
  let prevRow = new Uint8Array(stride)

  for (let y = 0; y < height; y++) {
    const filter = raw[rpos++]
    const row = new Uint8Array(stride)
    for (let x = 0; x < stride; x++) {
      const val = raw[rpos++]
      const a = x > 0 ? row[x - 1] : 0
      const b = prevRow[x]
      const c = x > 0 ? prevRow[x - 1] : 0
      let out = val
      if (filter === 1) out = (val + a) & 0xff
      else if (filter === 2) out = (val + b) & 0xff
      else if (filter === 3) out = (val + ((a + b) >> 1)) & 0xff
      else if (filter === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        out = (val + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff
      }
      row[x] = out
    }
    prevRow = row
    for (let x = 0; x < width; x++) {
      idxGrid[y][x] = x % 2 === 0 ? row[x >> 1] >> 4 : row[x >> 1] & 0xf
    }
  }

  const isOutside = Array.from({ length: height }, () => new Uint8Array(width))
  const queue: number[] = []
  const seed = (sx: number, sy: number) => {
    const idx = idxGrid[sy][sx]
    const alpha = idx < trns.length ? trns[idx] : 255
    if (alpha === 0 && !isOutside[sy][sx]) {
      isOutside[sy][sx] = 1
      queue.push(sx, sy)
    }
  }
  seed(0, 0)
  seed(width - 1, 0)
  seed(0, height - 1)
  seed(width - 1, height - 1)

  let head = 0
  while (head < queue.length) {
    const cx = queue[head++]
    const cy = queue[head++]
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const nx = cx + dx
      const ny = cy + dy
      if (nx < 0 || nx >= width || ny < 0 || ny >= height || isOutside[ny][nx]) continue
      const idx = idxGrid[ny][nx]
      const alpha = idx < trns.length ? trns[idx] : 255
      if (alpha === 0) {
        isOutside[ny][nx] = 1
        queue.push(nx, ny)
      }
    }
  }

  const rgbaRows = Buffer.alloc(height * (1 + width * 4))
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4)
    rgbaRows[rowStart] = 0
    for (let x = 0; x < width; x++) {
      const p = rowStart + 1 + x * 4
      const idx = idxGrid[y][x]
      const baseAlpha = idx < trns.length ? trns[idx] : 255
      if (baseAlpha === 0) {
        if (!isOutside[y][x]) {
          rgbaRows[p] = 250
          rgbaRows[p + 1] = 248
          rgbaRows[p + 2] = 245
          rgbaRows[p + 3] = 255
        }
        continue
      }

      const [r, g, b] = plte[idx] ?? [1, 1, 1]
      let touchesOutside = false
      for (let dy = -2; dy <= 2 && !touchesOutside; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const nx = x + dx
          const ny = y + dy
          if (nx >= 0 && nx < width && ny >= 0 && ny < height && isOutside[ny][nx]) {
            touchesOutside = true
            break
          }
        }
      }

      if (touchesOutside) {
        const lum = (r + g + b) / (3 * 255)
        rgbaRows[p] = 1
        rgbaRows[p + 1] = 1
        rgbaRows[p + 2] = 1
        rgbaRows[p + 3] = Math.max(0, Math.min(255, Math.round((1 - lum) * 255)))
      } else {
        rgbaRows[p] = r
        rgbaRows[p + 1] = g
        rgbaRows[p + 2] = b
        rgbaRows[p + 3] = 255
      }
    }
  }

  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 6

  const outPng = Buffer.concat([
    pngSig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(rgbaRows)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
  return `data:image/png;base64,${outPng.toString('base64')}`
}

type OGFontOption = NonNullable<ConstructorParameters<typeof ImageResponse>[1]>['fonts']

function readBaseOGFonts(): OGFontOption {
  const fontsDir = join(process.cwd(), 'public', 'og-fonts')
  const specs: Array<{ file: string; name: string; weight: 600 | 800 }> = [
    { file: 'BarlowCondensed-ExtraBold.ttf', name: 'Barlow Condensed', weight: 800 },
    { file: 'Inter-SemiBold.ttf', name: 'Inter', weight: 600 },
  ]
  const loaded: NonNullable<OGFontOption> = []
  for (const spec of specs) {
    const fontPath = join(fontsDir, spec.file)
    if (!existsSync(fontPath)) continue
    loaded.push({
      name: spec.name,
      data: readFileSync(fontPath),
      weight: spec.weight,
      style: 'normal',
    })
  }
  return loaded.length > 0 ? loaded : undefined
}

export function generateBaseOGImage() {
  const crestWidth = 336
  const crestHeight = Math.round((crestWidth * 419) / 400)
  const scale = crestWidth / 400
  const inset = 6
  const shadowLeft = Math.round((32 + inset) * scale)
  const shadowTop = Math.round((35 + inset) * scale)
  const shadowWidth = Math.round((334 - inset * 2) * scale)
  const shadowHeight = Math.round((348 - inset * 2) * scale)

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
          backgroundColor: '#111317',
          backgroundImage:
            'radial-gradient(circle at 28% 50%, rgba(243, 101, 39, 0.16) 0%, rgba(243, 101, 39, 0.03) 34%, rgba(17, 19, 23, 0) 62%), linear-gradient(155deg, #191C22 0%, #101216 100%)',
        }}
      >
        <svg
          width={1200}
          height={630}
          viewBox="0 0 1200 630"
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: 1200,
            height: 630,
          }}
        >
          {/* Outer rink boards */}
          <rect
            x={42}
            y={38}
            width={1116}
            height={554}
            rx={88}
            ry={88}
            fill="none"
            stroke="rgba(255, 255, 255, 0.075)"
            strokeWidth={2}
          />
          {/* Left & right goal lines */}
          <line x1={130} y1={38} x2={130} y2={592} stroke="rgba(243, 101, 39, 0.2)" strokeWidth={1.75} />
          <line x1={1070} y1={38} x2={1070} y2={592} stroke="rgba(243, 101, 39, 0.2)" strokeWidth={1.75} />
          {/* Left & right blue lines */}
          <line x1={442} y1={38} x2={442} y2={592} stroke="rgba(96, 165, 250, 0.18)" strokeWidth={2.5} />
          <line x1={758} y1={38} x2={758} y2={592} stroke="rgba(96, 165, 250, 0.18)" strokeWidth={2.5} />
          {/* Center line & center-ice circle */}
          <line x1={600} y1={38} x2={600} y2={592} stroke="rgba(243, 101, 39, 0.22)" strokeWidth={2.5} />
          <circle cx={600} cy={315} r={88} fill="none" stroke="rgba(243, 101, 39, 0.16)" strokeWidth={1.75} />
          <circle cx={600} cy={315} r={4} fill="rgba(243, 101, 39, 0.24)" />
          {/* Right-side goalie crease */}
          <path
            d="M 1070 263 A 52 52 0 0 0 1070 367 Z"
            fill="rgba(96, 165, 250, 0.09)"
            stroke="rgba(243, 101, 39, 0.26)"
            strokeWidth={1.75}
          />
          {/* Corner faceoff dots */}
          <circle cx={232} cy={165} r={3.5} fill="rgba(255, 255, 255, 0.1)" />
          <circle cx={232} cy={465} r={3.5} fill="rgba(255, 255, 255, 0.1)" />
          <circle cx={968} cy={165} r={3.5} fill="rgba(255, 255, 255, 0.1)" />
          <circle cx={968} cy={465} r={3.5} fill="rgba(255, 255, 255, 0.1)" />
        </svg>

        {/* Full-width top orange accent bar */}
        <div
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            width: 1200,
            height: 6,
            backgroundColor: '#F36527',
          }}
        />

        <div
          style={{
            display: 'flex',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 52,
            paddingLeft: 76,
            paddingRight: 132,
          }}
        >
          <div
            style={{
              position: 'relative',
              width: crestWidth,
              height: crestHeight,
              display: 'flex',
              flexShrink: 0,
            }}
          >
            <div
              style={{
                position: 'absolute',
                left: shadowLeft,
                top: shadowTop,
                width: shadowWidth,
                height: shadowHeight,
                borderRadius: '9999px',
                backgroundColor: 'transparent',
                boxShadow: '0 26px 58px rgba(0, 0, 0, 0.72), 0 8px 20px rgba(0, 0, 0, 0.48)',
              }}
            />
            <img
              src={readCleanBashLogoBase64()}
              width={crestWidth}
              height={crestHeight}
              alt=""
              style={{
                position: 'relative',
                width: crestWidth,
                height: crestHeight,
              }}
            />
          </div>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'center',
              alignItems: 'flex-start',
            }}
          >
            <div
              style={{
                fontFamily: 'Barlow Condensed',
                fontWeight: 800,
                fontSize: 88,
                lineHeight: 0.92,
                letterSpacing: '-0.02em',
                color: '#F5F3EF',
              }}
            >
              BAY AREA
            </div>
            <div
              style={{
                fontFamily: 'Barlow Condensed',
                fontWeight: 800,
                fontSize: 88,
                lineHeight: 0.94,
                letterSpacing: '-0.02em',
                color: '#F5F3EF',
              }}
            >
              STREET HOCKEY
            </div>
            <div
              style={{
                width: 88,
                height: 6,
                backgroundColor: '#F36527',
                marginTop: 22,
                marginBottom: 18,
              }}
            />
            <div
              style={{
                fontFamily: 'Inter',
                fontWeight: 600,
                fontSize: 24,
                letterSpacing: '0.2em',
                color: '#B5AEA5',
              }}
            >
              EST. 1991
            </div>
          </div>
        </div>
      </div>
    ),
    { ...ogSize, fonts: readBaseOGFonts() }
  )
}

export function generateOGImage(title: string, subtitle?: string) {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#f8f9fc',
          position: 'relative',
        }}
      >
        <img src={bashLogoBase64()} width={280} height={280} alt="" />
        <div
          style={{
            fontSize: 80,
            fontWeight: 700,
            color: '#1a1a1a',
            letterSpacing: '-3px',
            textAlign: 'center',
            maxWidth: '90%',
            marginTop: 20,
          }}
        >
          {title}
        </div>
        {subtitle && (
          <div
            style={{
              fontSize: 32,
              color: '#666',
              marginTop: 4,
              textAlign: 'center',
            }}
          >
            {subtitle}
          </div>
        )}
      </div>
    ),
    { ...ogSize }
  )
}

export function generateTeamOGImage(title: string, teamSlug: string, subtitle?: string) {
  const teamLogo = getTeamLogoBase64(teamSlug)

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#f8f9fc',
          position: 'relative',
        }}
      >
        <img src={teamLogo || bashLogoBase64()} width={260} height={260} alt="" />
        <div
          style={{
            fontSize: 72,
            fontWeight: 700,
            color: '#1a1a1a',
            letterSpacing: '-2px',
            textAlign: 'center',
            maxWidth: '90%',
            marginTop: 20,
          }}
        >
          {title}
        </div>
        {subtitle && (
          <div
            style={{
              fontSize: 32,
              color: '#666',
              marginTop: 4,
              textAlign: 'center',
            }}
          >
            {subtitle}
          </div>
        )}
        <BashWatermark />
      </div>
    ),
    { ...ogSize }
  )
}

export function generateGameOGImage(opts: {
  awayTeam: string
  homeTeam: string
  awaySlug: string
  homeSlug: string
  score?: string
  date: string
}) {
  const awayLogo = getTeamLogoBase64(opts.awaySlug)
  const homeLogo = getTeamLogoBase64(opts.homeSlug)
  const fallback = bashLogoBase64()

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#f8f9fc',
          position: 'relative',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 60,
          }}
        >
          {/* Away team */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
            <img src={awayLogo || fallback} width={220} height={220} alt="" />
            <div style={{ fontSize: 32, fontWeight: 600, color: '#1a1a1a' }}>{opts.awayTeam}</div>
          </div>

          {/* Score or @ */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
            {opts.score ? (
              <div style={{ fontSize: 96, fontWeight: 800, color: '#1a1a1a', letterSpacing: '-2px' }}>
                {opts.score}
              </div>
            ) : (
              <div style={{ fontSize: 64, fontWeight: 700, color: '#999' }}>@</div>
            )}
          </div>

          {/* Home team */}
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
            <img src={homeLogo || fallback} width={220} height={220} alt="" />
            <div style={{ fontSize: 32, fontWeight: 600, color: '#1a1a1a' }}>{opts.homeTeam}</div>
          </div>
        </div>

        {/* Date */}
        <div style={{ fontSize: 28, color: '#888', marginTop: 16 }}>{opts.date}</div>

        <BashWatermark />
      </div>
    ),
    { ...ogSize }
  )
}

export function generateDraftOGImage(opts: {
  name: string
  date?: string
  time?: string
  location?: string
}) {
  const logoSrc = readImageBase64('images/draft-logo-sm.png') || bashLogoBase64()
  const subtitle = [opts.date, opts.time, opts.location].filter(Boolean).join(' · ')

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#f8f9fc',
          position: 'relative',
        }}
      >
        <img src={logoSrc} width={200} height={200} alt="" style={{ borderRadius: 20 }} />
        <div
          style={{
            fontSize: 64,
            fontWeight: 700,
            color: '#1a1a1a',
            letterSpacing: '-2px',
            textAlign: 'center',
            maxWidth: '90%',
            marginTop: 20,
          }}
        >
          {`BASH ${opts.name}`}
        </div>
        {subtitle && (
          <div
            style={{
              fontSize: 28,
              color: '#666',
              marginTop: 12,
              textAlign: 'center',
            }}
          >
            {subtitle}
          </div>
        )}
        <BashWatermark />
      </div>
    ),
    { ...ogSize }
  )
}

function renderOGSeriesTeamRow(side: SeriesSide, score: number | string, won: boolean, lost: boolean) {
  const logo = !side.isTbd ? getTeamLogoBase64(side.slug) : null
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '8px 12px',
        gap: 8,
        opacity: lost ? 0.5 : 1,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        {logo ? (
          <img src={logo} width={22} height={22} alt="" style={{ objectFit: 'contain' }} />
        ) : (
          <div
            style={{
              width: 22,
              height: 22,
              borderRadius: 11,
              backgroundColor: '#e5e7eb',
            }}
          />
        )}
        <div
          style={{
            fontSize: 16,
            fontWeight: won ? 700 : 500,
            color: '#111111',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {side.name}
        </div>
      </div>
      <div
        style={{
          fontSize: 16,
          fontWeight: won ? 700 : 600,
          color: won ? '#111111' : '#666666',
        }}
      >
        {String(score)}
      </div>
    </div>
  )
}

function renderOGSeriesCard(series: BracketSeries) {
  const isSingleGame = series.games.length === 1
  const singleGame = isSingleGame ? series.games[0] : null
  const seriesLabel =
    series.seriesId === 'play-in' ? 'Play-In' : series.seriesId === 'final' ? 'Final' : series.seriesId.toUpperCase()

  const topScore = isSingleGame
    ? singleGame?.status === 'final' || singleGame?.status === 'live'
      ? (singleGame.awayScore ?? 0)
      : '–'
    : series.top.wins
  const bottomScore = isSingleGame
    ? singleGame?.status === 'final' || singleGame?.status === 'live'
      ? (singleGame.homeScore ?? 0)
      : '–'
    : series.bottom.wins

  return (
    <div
      key={series.seriesId}
      style={{
        display: 'flex',
        flexDirection: 'column',
        borderRadius: 10,
        border: '1px solid #e2e4ea',
        backgroundColor: '#ffffff',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '5px 12px',
          backgroundColor: '#f3f4f6',
          borderBottom: '1px solid #e5e7eb',
          fontSize: 12,
          color: '#6b7280',
        }}
      >
        <div style={{ fontWeight: 700 }}>{seriesLabel}</div>
        <div>{isSingleGame ? 'Single Game' : `Best of ${series.games.length}`}</div>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {renderOGSeriesTeamRow(series.top, topScore, series.clinchedBy === 'top', series.clinchedBy === 'bottom')}
        <div style={{ height: 1, backgroundColor: '#f1f5f9' }} />
        {renderOGSeriesTeamRow(series.bottom, bottomScore, series.clinchedBy === 'bottom', series.clinchedBy === 'top')}
      </div>
    </div>
  )
}

export function generatePlayoffBracketOGImage(rounds: BracketRoundColumn[], seasonLabel?: string) {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          padding: '32px 40px 64px 40px',
          backgroundColor: '#f8f9fc',
          position: 'relative',
          gap: 20,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <img src={bashLogoBase64()} width={44} height={44} alt="" />
            <div style={{ fontSize: 32, fontWeight: 700, color: '#111111', letterSpacing: '-0.02em' }}>
              Playoff Bracket
            </div>
          </div>
          {seasonLabel && (
            <div style={{ fontSize: 20, fontWeight: 600, color: '#6b7280' }}>
              {seasonLabel}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'row', flex: 1, gap: 20 }}>
          {rounds.map((col) => (
            <div
              key={col.round}
              style={{
                display: 'flex',
                flexDirection: 'column',
                flex: 1,
                gap: 10,
              }}
            >
              <div
                style={{
                  fontSize: 13,
                  fontWeight: 700,
                  color: '#6b7280',
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                }}
              >
                {col.label}
              </div>
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  flex: 1,
                  justifyContent: col.round === 'play-in' ? 'flex-start' : 'space-around',
                  gap: 14,
                }}
              >
                {col.series.map((s) => renderOGSeriesCard(s))}
              </div>
            </div>
          ))}
        </div>

        <BashWatermark />
      </div>
    ),
    { ...ogSize }
  )
}

export function generatePlayoffOddsOGImage(snapshot: PlayoffOddsSnapshot, seasonLabel?: string) {
  const allTeamsQualify = snapshot.format.allTeamsQualify
  const title = allTeamsQualify ? 'Projected Seed' : 'Chance Will Make Playoffs'

  const orderedTeams = [...snapshot.teams]
    .sort((a, b) => b.playoffPct - a.playoffPct || a.avgSeed - b.avgSeed || b.pts - a.pts)
    .map((t) => {
      const { stroke, outline } = getTeamChartColor(t.slug, snapshot.teamColors)
      return {
        slug: t.slug,
        name: t.name,
        playoffPct: t.playoffPct,
        avgSeed: t.avgSeed,
        color: stroke,
        outline,
        logo: getTeamLogoBase64(t.slug),
      }
    })

  const timeline = snapshot.timeline
  const chartW = 700
  const chartH = 380
  const plotW = chartW
  const plotH = chartH

  const teamCount = Math.max(2, snapshot.format.teamCount)
  const yForValue = (val: number) => {
    if (allTeamsQualify) {
      const clamped = Math.max(1, Math.min(teamCount, val))
      return 8 + ((clamped - 1) / (teamCount - 1)) * (plotH - 16)
    }
    const clamped = Math.max(0, Math.min(100, val))
    return 8 + (1 - clamped / 100) * (plotH - 16)
  }

  const xForIndex = (idx: number) => {
    if (timeline.length <= 1) return plotW / 2
    return 8 + (idx / (timeline.length - 1)) * (plotW - 16)
  }

  const yTicks = allTeamsQualify
    ? Array.from({ length: teamCount }, (_, i) => i + 1)
    : [100, 75, 50, 25, 0]

  const xTickIndices: number[] = []
  if (timeline.length > 0) {
    const step = Math.max(1, Math.floor((timeline.length - 1) / 4))
    for (let i = 0; i < timeline.length; i += step) xTickIndices.push(i)
    if (xTickIndices[xTickIndices.length - 1] !== timeline.length - 1) {
      xTickIndices.push(timeline.length - 1)
    }
  }

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          padding: '32px 40px 56px 40px',
          backgroundColor: '#f8f9fc',
          position: 'relative',
          gap: 16,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <img src={bashLogoBase64()} width={42} height={42} alt="" />
            <div style={{ fontSize: 30, fontWeight: 700, color: '#111111', letterSpacing: '-0.02em' }}>
              {title}
            </div>
          </div>
          {seasonLabel && (
            <div style={{ fontSize: 20, fontWeight: 600, color: '#6b7280' }}>
              {seasonLabel}
            </div>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'row', flex: 1, gap: 24, alignItems: 'center' }}>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              backgroundColor: '#ffffff',
              borderRadius: 12,
              border: '1px solid #e2e4ea',
              padding: '20px 24px 16px 16px',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'row', gap: 10 }}>
              {/* Y-axis labels */}
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  height: chartH,
                  width: 44,
                  alignItems: 'flex-end',
                  fontSize: 13,
                  fontWeight: 600,
                  color: '#6b7280',
                }}
              >
                {yTicks.map((tick) => (
                  <div key={tick}>{allTeamsQualify ? `#${tick}` : `${tick}%`}</div>
                ))}
              </div>

              {/* SVG plot */}
              <svg width={chartW} height={chartH} viewBox={`0 0 ${chartW} ${chartH}`}>
                {yTicks.map((tick) => {
                  const y = yForValue(tick)
                  return (
                    <line
                      key={tick}
                      x1={0}
                      y1={y}
                      x2={chartW}
                      y2={y}
                      stroke="#eef0f5"
                      strokeWidth={1.5}
                    />
                  )
                })}

                {orderedTeams.flatMap((t) => {
                  const coords = timeline.map((pt, idx) => {
                    const entry = pt.teams[t.slug]
                    const rawVal = allTeamsQualify ? (entry?.avgSeed ?? teamCount) : (entry?.playoffPct ?? 0)
                    return [xForIndex(idx), yForValue(rawVal)] as const
                  })
                  const pathD = coords
                    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`)
                    .join(' ')
                  const lastCoord = coords[coords.length - 1]
                  const els = []
                  if (t.outline) {
                    els.push(
                      <path
                        key={`${t.slug}-outline`}
                        fill="none"
                        stroke={t.outline}
                        strokeWidth={5.5}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d={pathD}
                      />,
                    )
                  }
                  els.push(
                    <path
                      key={t.slug}
                      fill="none"
                      stroke={t.color}
                      strokeWidth={3.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      d={pathD}
                    />,
                  )
                  if (lastCoord) {
                    els.push(
                      <circle
                        key={`${t.slug}-dot`}
                        cx={lastCoord[0]}
                        cy={lastCoord[1]}
                        r={4.5}
                        fill={t.color}
                        stroke={t.outline ?? '#ffffff'}
                        strokeWidth={1.5}
                      />,
                    )
                  }
                  return els
                })}
              </svg>
            </div>

            {/* X-axis labels */}
            <div
              style={{
                display: 'flex',
                flexDirection: 'row',
                justifyContent: 'space-between',
                paddingLeft: 54,
                fontSize: 13,
                fontWeight: 500,
                color: '#6b7280',
              }}
            >
              {xTickIndices.map((idx) => (
                <div key={idx}>{timeline[idx].label}</div>
              ))}
            </div>
          </div>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              flex: 1,
              gap: 10,
              justifyContent: 'center',
            }}
          >
            {orderedTeams.map((t) => (
              <div
                key={t.slug}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  backgroundColor: '#ffffff',
                  border: '1px solid #e2e4ea',
                  borderRadius: 8,
                  padding: '8px 12px',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                  <div
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 5,
                      backgroundColor: t.color,
                      ...(t.outline ? { border: `1px solid ${t.outline}` } : {}),
                    }}
                  />
                  {t.logo && <img src={t.logo} width={22} height={22} alt="" style={{ objectFit: 'contain' }} />}
                  <div
                    style={{
                      fontSize: 15,
                      fontWeight: 600,
                      color: '#111111',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {t.name}
                  </div>
                </div>
                <div style={{ fontSize: 16, fontWeight: 700, color: '#111111' }}>
                  {allTeamsQualify ? `#${t.avgSeed.toFixed(1)}` : `${Math.round(t.playoffPct)}%`}
                </div>
              </div>
            ))}
          </div>
        </div>

        <BashWatermark />
      </div>
    ),
    { ...ogSize }
  )
}

export function generatePlayoffWheelOGImage(snapshot: PlayoffOddsSnapshot, seasonLabel?: string) {
  const rounds = snapshot.playoffRounds ?? []
  const orderedTeams = computeWheelTeamOrder(snapshot.teams)
  const cupName = snapshot.seasonType === 'summer' ? 'Summer Cup' : 'BASH Cup'
  const championTeam = snapshot.championSlug
    ? orderedTeams.find((t) => t.slug === snapshot.championSlug) ?? null
    : null

  const wheelSize = 588
  const cx = wheelSize / 2
  const cy = wheelSize / 2
  const rInner = 46
  const rOuter = 212
  const ringGap = 2.5
  const rLogo = 256
  const logoRadius = 21

  const ringRadii = computeRingRadii(rounds.length, rInner, rOuter, ringGap)

  const ringLayouts = rounds.map((round, ringIndex) => {
    const { innerR, outerR, midR } = ringRadii[ringIndex]
    const pillWidth = Math.max(62, Math.round(round.label.length * 6.4 + 18))
    const pillHalfWidth = pillWidth / 2

    const total = orderedTeams.reduce(
      (sum, team) => sum + Math.max(0, team.roundPcts?.[round.key] ?? 0),
      0
    )

    let cursorDeg = 0
    const slices: Array<{
      slug: string
      path: string
      fill: string
      stroke: string
      strokeWidth: number
      textColor: '#111827' | '#ffffff'
      label: string | null
      labelX: number
      labelY: number
      startDeg: number
      endDeg: number
    }> = []

    if (total > 0) {
      for (const team of orderedTeams) {
        const pct = Math.max(0, team.roundPcts?.[round.key] ?? 0)
        if (pct <= 0) continue
        const sweep = (pct / total) * 360
        const startDeg = cursorDeg
        const endDeg = cursorDeg + sweep
        cursorDeg = endDeg

        const baseHex = resolveTeamColor(team.slug, snapshot.teamColors)
        const colors = getRingSliceColors(baseHex, ringIndex, rounds.length)
        const placement = computeLabelPlacement(startDeg, endDeg, midR, pillHalfWidth)
        const label = placement ? formatWheelSlicePct(pct, placement.spanDeg) : null
        const pt = placement
          ? polarToCartesian(cx, cy, midR, placement.angleDeg)
          : { x: cx, y: cy }

        slices.push({
          slug: team.slug,
          path: annularSectorPath(cx, cy, innerR, outerR, startDeg, endDeg),
          fill: colors.fill,
          stroke: colors.stroke ?? '#ffffff',
          strokeWidth: colors.stroke ? 1 : 1.75,
          textColor: colors.textColor,
          label,
          labelX: pt.x,
          labelY: pt.y,
          startDeg,
          endDeg,
        })
      }
    }

    return { round, midR, pillWidth, slices }
  })

  const outerSlices = ringLayouts[0]?.slices ?? []
  const logoNodes = (() => {
    const raw = outerSlices.map((s) => ({
      slug: s.slug,
      targetDeg: (s.startDeg + s.endDeg) / 2,
    }))
    const resolved = resolveLogoAngles(raw, 18)
    return resolved.map((entry) => {
      const anchor = polarToCartesian(cx, cy, rOuter + 2, entry.targetDeg)
      const elbow = polarToCartesian(cx, cy, rOuter + 14, entry.targetDeg)
      const center = polarToCartesian(cx, cy, rLogo, entry.placedDeg)
      const baseHex = resolveTeamColor(entry.slug, snapshot.teamColors)
      const badgeColor = getTeamLogoColor(entry.slug) ?? baseHex
      const rawUrl = getTeamLogoUrl(entry.slug, snapshot.seasonId)
      const logoBase64 = rawUrl ? readImageBase64(rawUrl) : getTeamLogoBase64(entry.slug)
      const isYetis = rawUrl === '/team-logos/yetis_1024.png'
      return {
        slug: entry.slug,
        anchor,
        elbow,
        center,
        badgeColor,
        logoBase64,
        isYetis,
      }
    })
  })()

  const championRawUrl = championTeam ? getTeamLogoUrl(championTeam.slug, snapshot.seasonId) : null
  const championLogo = championTeam
    ? (championRawUrl ? readImageBase64(championRawUrl) : getTeamLogoBase64(championTeam.slug))
    : null

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: '#ffffff',
          position: 'relative',
        }}
      >
        {/* Top-left Title */}
        <div
          style={{
            position: 'absolute',
            top: 28,
            left: 36,
            display: 'flex',
            flexDirection: 'column',
            gap: 4,
          }}
        >
          <div style={{ fontSize: 28, fontWeight: 700, color: '#0f172a', letterSpacing: '-0.02em' }}>
            Championship Odds
          </div>
          {seasonLabel && (
            <div style={{ fontSize: 18, fontWeight: 600, color: '#64748b' }}>
              {seasonLabel}
            </div>
          )}
        </div>

        {/* Centered Championship Wheel */}
        <div
          style={{
            position: 'relative',
            width: wheelSize,
            height: wheelSize,
            display: 'flex',
          }}
        >
          <svg width={wheelSize} height={wheelSize} viewBox={`0 0 ${wheelSize} ${wheelSize}`}>
            {logoNodes.map((node) => (
              <path
                key={`tick-${node.slug}`}
                d={`M ${node.anchor.x.toFixed(1)} ${node.anchor.y.toFixed(1)} L ${node.elbow.x.toFixed(1)} ${node.elbow.y.toFixed(1)} L ${node.center.x.toFixed(1)} ${node.center.y.toFixed(1)}`}
                fill="none"
                stroke="#cbd5e1"
                strokeWidth={1.4}
              />
            ))}

            {ringLayouts.flatMap((rl) =>
              rl.slices.map((s) => (
                <path
                  key={`${rl.round.key}-${s.slug}`}
                  d={s.path}
                  fill={s.fill}
                  stroke={s.stroke}
                  strokeWidth={s.strokeWidth}
                />
              ))
            )}

            <circle
              cx={cx}
              cy={cy}
              r={rInner - 2}
              fill="#ffffff"
              stroke="#e2e5ea"
              strokeWidth={1.2}
            />
          </svg>

          {/* Inline slice percentages */}
          {ringLayouts.flatMap((rl) =>
            rl.slices
              .filter((s) => s.label !== null)
              .map((s) => (
                <div
                  key={`lbl-${rl.round.key}-${s.slug}`}
                  style={{
                    position: 'absolute',
                    left: Math.round(s.labelX - 28),
                    top: Math.round(s.labelY - 8),
                    width: 56,
                    height: 16,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 12,
                    fontWeight: 700,
                    color: s.textColor,
                  }}
                >
                  {s.label}
                </div>
              ))
          )}

          {/* 12 o'clock ring title pills */}
          {ringLayouts.map((rl) => (
            <div
              key={`pill-${rl.round.key}`}
              style={{
                position: 'absolute',
                left: Math.round(cx - rl.pillWidth / 2),
                top: Math.round(cy - rl.midR - 9),
                width: rl.pillWidth,
                height: 18,
                borderRadius: 9,
                backgroundColor: 'rgba(15, 23, 42, 0.84)',
                color: '#ffffff',
                fontSize: 10.5,
                fontWeight: 700,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {rl.round.label}
            </div>
          ))}

          {/* Orbiting team logo badges */}
          {logoNodes.map((node) => (
            <div
              key={`logo-${node.slug}`}
              style={{
                position: 'absolute',
                left: Math.round(node.center.x - logoRadius),
                top: Math.round(node.center.y - logoRadius),
                width: logoRadius * 2,
                height: logoRadius * 2,
                borderRadius: logoRadius,
                backgroundColor: node.badgeColor,
                border: '1.5px solid rgba(15, 23, 42, 0.16)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {node.isYetis && (
                <div
                  style={{
                    position: 'absolute',
                    width: 20,
                    height: 20,
                    borderRadius: 10,
                    backgroundColor: '#ffffff',
                  }}
                />
              )}
              {node.logoBase64 && (
                <img
                  src={node.logoBase64}
                  width={30}
                  height={30}
                  alt=""
                  style={{ objectFit: 'contain' }}
                />
              )}
            </div>
          ))}

          {/* Center hole */}
          <div
            style={{
              position: 'absolute',
              left: cx - (rInner - 4),
              top: cy - (rInner - 4),
              width: (rInner - 4) * 2,
              height: (rInner - 4) * 2,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 3,
            }}
          >
            <img
              src={championLogo ?? bashLogoBase64()}
              width={28}
              height={28}
              alt=""
              style={{ objectFit: 'contain' }}
            />
            <div
              style={{
                fontSize: 10,
                fontWeight: 700,
                color: championLogo ? '#047857' : '#475569',
              }}
            >
              {championLogo ? 'Champion' : cupName}
            </div>
          </div>
        </div>

        <BashWatermark />
      </div>
    ),
    { ...ogSize }
  )
}

