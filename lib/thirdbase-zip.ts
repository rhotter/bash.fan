import fs from "node:fs"
import path from "node:path"
import zlib from "node:zlib"

export const MAX_ZIP_ENTRY_BYTES = 5 * 1024 * 1024 // 5 MB hard cap against zip bombs

const EOCD_SIGNATURE = 0x06054b50
const CENTRAL_DIR_SIGNATURE = 0x02014b50
const LOCAL_HEADER_SIGNATURE = 0x04034b50

export interface ZipEntryMeta {
  /** Exact path stored in the archive (preserves canonical casing). */
  name: string
  /** Lowercase normalized lookup key. */
  key: string
  compressionMethod: number
  compressedSize: number
  uncompressedSize: number
  localHeaderOffset: number
}

export interface ZipArchive {
  entries: ReadonlyMap<string, ZipEntryMeta>
  sizeBytes: number
  has(key: string): boolean
  getMeta(key: string): ZipEntryMeta | undefined
  readEntry(key: string): Buffer | null
  listKeys(): string[]
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

export function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

/**
 * Normalize an archive lookup key (leading slashes stripped, backslashes
 * converted, collapsed slashes, lowercased). Never touches the filesystem.
 */
export function normalizeZipKey(rawKey: string): string {
  return rawKey
    .replace(/\\/g, "/")
    .replace(/^\/+/, "")
    .toLowerCase()
}

/**
 * Parse a PKWARE ZIP buffer into an O(1) case-insensitive Central Directory index.
 * Zero external dependencies — uses Node's built-in `node:zlib.inflateRawSync`.
 */
export function parseZipBuffer(
  buffer: Buffer,
  maxEntryBytes: number = MAX_ZIP_ENTRY_BYTES,
): ZipArchive {
  if (buffer.length < 22) {
    throw new Error("Invalid ZIP archive: buffer too short for End of Central Directory")
  }

  // Locate End of Central Directory (EOCD) scanning backward (max comment length = 65535)
  const minOffset = Math.max(0, buffer.length - 22 - 65535)
  let eocdOffset = -1
  for (let i = buffer.length - 22; i >= minOffset; i--) {
    if (buffer.readUInt32LE(i) === EOCD_SIGNATURE) {
      const commentLen = buffer.readUInt16LE(i + 20)
      if (i + 22 + commentLen === buffer.length) {
        eocdOffset = i
        break
      }
    }
  }

  if (eocdOffset === -1) {
    throw new Error("Invalid ZIP archive: End of Central Directory signature not found")
  }

  const totalEntries = buffer.readUInt16LE(eocdOffset + 10)
  const centralDirSize = buffer.readUInt32LE(eocdOffset + 12)
  const centralDirOffset = buffer.readUInt32LE(eocdOffset + 16)

  if (centralDirOffset + centralDirSize > buffer.length) {
    throw new Error("Invalid ZIP archive: Central Directory extends past end of buffer")
  }

  const entries = new Map<string, ZipEntryMeta>()
  let cursor = centralDirOffset

  for (let idx = 0; idx < totalEntries; idx++) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== CENTRAL_DIR_SIGNATURE) {
      throw new Error(`Invalid ZIP archive: corrupt Central Directory entry at index ${idx}`)
    }

    const compressionMethod = buffer.readUInt16LE(cursor + 10)
    const compressedSize = buffer.readUInt32LE(cursor + 20)
    const uncompressedSize = buffer.readUInt32LE(cursor + 24)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42)

    const nameStart = cursor + 46
    const nameEnd = nameStart + nameLength
    if (nameEnd > buffer.length) {
      throw new Error(`Invalid ZIP archive: truncated entry filename at index ${idx}`)
    }

    const name = buffer.subarray(nameStart, nameEnd).toString("utf8")
    cursor = nameEnd + extraLength + commentLength

    // Skip directory entries
    if (name.endsWith("/")) continue

    const key = normalizeZipKey(name)
    entries.set(key, {
      name,
      key,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    })
  }

  function readEntry(rawKey: string): Buffer | null {
    const meta = entries.get(normalizeZipKey(rawKey))
    if (!meta) return null

    if (meta.uncompressedSize > maxEntryBytes || meta.compressedSize > maxEntryBytes) {
      throw new Error(
        `ZIP entry "${meta.name}" exceeds maximum allowed size (${Math.max(meta.uncompressedSize, meta.compressedSize)} > ${maxEntryBytes})`,
      )
    }
    if (meta.compressionMethod === 0 && meta.compressedSize !== meta.uncompressedSize) {
      throw new Error(
        `Invalid ZIP archive: stored entry "${meta.name}" size mismatch (${meta.compressedSize} !== ${meta.uncompressedSize})`,
      )
    }

    const lh = meta.localHeaderOffset
    if (lh + 30 > buffer.length || buffer.readUInt32LE(lh) !== LOCAL_HEADER_SIGNATURE) {
      throw new Error(`Invalid ZIP archive: corrupt Local File Header for "${meta.name}"`)
    }

    const lfhNameLen = buffer.readUInt16LE(lh + 26)
    const lfhExtraLen = buffer.readUInt16LE(lh + 28)
    const dataStart = lh + 30 + lfhNameLen + lfhExtraLen
    const dataEnd = dataStart + meta.compressedSize

    if (dataEnd > buffer.length) {
      throw new Error(`Invalid ZIP archive: truncated entry payload for "${meta.name}"`)
    }

    const payload = buffer.subarray(dataStart, dataEnd)

    if (meta.compressionMethod === 0) {
      return Buffer.from(payload)
    }
    if (meta.compressionMethod === 8) {
      return zlib.inflateRawSync(payload, { maxOutputLength: maxEntryBytes })
    }

    throw new Error(`Unsupported ZIP compression method ${meta.compressionMethod} for "${meta.name}"`)
  }

  return {
    entries,
    sizeBytes: buffer.length,
    has(rawKey: string) {
      return entries.has(normalizeZipKey(rawKey))
    },
    getMeta(rawKey: string) {
      return entries.get(normalizeZipKey(rawKey))
    },
    readEntry,
    listKeys() {
      return Array.from(entries.keys())
    },
  }
}

export interface ZipWriteEntry {
  name: string
  data: Buffer
  /** Defaults to true (Deflate). Set false (Store) for pre-compressed images/archives. */
  compress?: boolean
}

/**
 * Deterministic PKWARE ZIP writer (zero dependencies).
 * Produces reproducible byte-identical archives with fixed DOS timestamps.
 */
export function buildZipBuffer(inputEntries: ZipWriteEntry[]): Buffer {
  // Deterministic ordering by name
  const sorted = [...inputEntries].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  // Fixed DOS timestamp: 1999-12-31 23:59:58 (deterministic & thematically 1999!)
  const dosTime = (23 << 11) | (59 << 5) | 29
  const dosDate = ((1999 - 1980) << 9) | (12 << 5) | 31

  for (const entry of sorted) {
    const nameBuf = Buffer.from(entry.name, "utf8")
    const crc = crc32(entry.data)
    const shouldCompress = entry.compress !== false && entry.data.length > 64
    const deflated = shouldCompress ? zlib.deflateRawSync(entry.data, { level: 9 }) : entry.data
    const useDeflate = shouldCompress && deflated.length < entry.data.length
    const method = useDeflate ? 8 : 0
    const body = useDeflate ? deflated : entry.data

    // Local File Header (30 bytes + name)
    const lfh = Buffer.alloc(30)
    lfh.writeUInt32LE(LOCAL_HEADER_SIGNATURE, 0)
    lfh.writeUInt16LE(20, 4) // version needed (2.0)
    lfh.writeUInt16LE(0x0800, 6) // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8)
    lfh.writeUInt16LE(dosTime, 10)
    lfh.writeUInt16LE(dosDate, 12)
    lfh.writeUInt32LE(crc, 14)
    lfh.writeUInt32LE(body.length, 18)
    lfh.writeUInt32LE(entry.data.length, 22)
    lfh.writeUInt16LE(nameBuf.length, 26)
    lfh.writeUInt16LE(0, 28) // extra length

    localParts.push(lfh, nameBuf, body)

    // Central Directory Header (46 bytes + name)
    const cdh = Buffer.alloc(46)
    cdh.writeUInt32LE(CENTRAL_DIR_SIGNATURE, 0)
    cdh.writeUInt16LE(20, 4) // version made by
    cdh.writeUInt16LE(20, 6) // version needed
    cdh.writeUInt16LE(0x0800, 8) // UTF-8 filename flag
    cdh.writeUInt16LE(method, 10)
    cdh.writeUInt16LE(dosTime, 12)
    cdh.writeUInt16LE(dosDate, 14)
    cdh.writeUInt32LE(crc, 16)
    cdh.writeUInt32LE(body.length, 20)
    cdh.writeUInt32LE(entry.data.length, 24)
    cdh.writeUInt16LE(nameBuf.length, 28)
    cdh.writeUInt16LE(0, 30) // extra length
    cdh.writeUInt16LE(0, 32) // comment length
    cdh.writeUInt16LE(0, 34) // disk number start
    cdh.writeUInt16LE(0, 36) // internal attrs
    cdh.writeUInt32LE(0, 38) // external attrs
    cdh.writeUInt32LE(offset, 42)

    centralParts.push(cdh, nameBuf)
    offset += 30 + nameBuf.length + body.length
  }

  const centralDirBuf = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(EOCD_SIGNATURE, 0)
  eocd.writeUInt16LE(0, 4) // disk number
  eocd.writeUInt16LE(0, 6) // central dir start disk
  eocd.writeUInt16LE(sorted.length, 8)
  eocd.writeUInt16LE(sorted.length, 10)
  eocd.writeUInt32LE(centralDirBuf.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20) // comment length

  return Buffer.concat([...localParts, centralDirBuf, eocd])
}

let cachedArchive: ZipArchive | null = null
let cachedArchivePath: string | null = null

export function getThirdBaseArchivePath(): string {
  return path.join(process.cwd(), "data", "3rdbase-archive.zip")
}

export function getThirdBaseArchive(archivePath: string = getThirdBaseArchivePath()): ZipArchive {
  if (cachedArchive && cachedArchivePath === archivePath) {
    return cachedArchive
  }
  const buf = fs.readFileSync(archivePath)
  cachedArchive = parseZipBuffer(buf)
  cachedArchivePath = archivePath
  return cachedArchive
}
