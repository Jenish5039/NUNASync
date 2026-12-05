import { createHash } from 'node:crypto'
import { open, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import type { SelectedMovieFile } from '../../shared/ipc'

const SIZE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const
const SAMPLE_SLICE_BYTES = 64 * 1024

/**
 * Formats a non-negative byte count using 1024-step units for UI display.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    throw new RangeError(`Expected non-negative finite byte count, got ${bytes}`)
  }

  if (bytes < 1024) {
    return `${Math.trunc(bytes)} B`
  }

  let value = bytes
  let unitIndex = 0
  while (value >= 1024 && unitIndex < SIZE_UNITS.length - 1) {
    value /= 1024
    unitIndex += 1
  }

  return `${value.toFixed(2)} ${SIZE_UNITS[unitIndex]}`
}

/**
 * Computes a fast SHA-256 fingerprint over file size plus head, middle, and tail 64 KB chunks.
 * This verifies identical files in milliseconds without reading multi-gigabyte movies end-to-end.
 */
export async function computeSampleSha256(
  filePath: string,
  sizeBytes: number
): Promise<string> {
  const hash = createHash('sha256')
  hash.update(`size:${sizeBytes};`)

  if (sizeBytes === 0) {
    return hash.digest('hex')
  }

  const offsets = Array.from(
    new Set([
      0,
      Math.max(0, Math.floor(sizeBytes / 2) - Math.floor(SAMPLE_SLICE_BYTES / 2)),
      Math.max(0, sizeBytes - SAMPLE_SLICE_BYTES)
    ])
  ).sort((a, b) => a - b)

  const handle = await open(filePath, 'r')
  try {
    const buffer = Buffer.alloc(SAMPLE_SLICE_BYTES)
    for (const offset of offsets) {
      const lengthToRead = Math.min(SAMPLE_SLICE_BYTES, sizeBytes - offset)
      if (lengthToRead <= 0) {
        continue
      }
      const { bytesRead } = await handle.read(buffer, 0, lengthToRead, offset)
      hash.update(`@${offset}:`)
      hash.update(buffer.subarray(0, bytesRead))
    }
  } finally {
    await handle.close()
  }

  return hash.digest('hex')
}

/**
 * Reads filesystem metadata and fast sample fingerprint for a user-selected local movie file.
 */
export async function inspectMovieFile(filePath: string): Promise<SelectedMovieFile> {
  const fileStats = await stat(filePath)
  if (!fileStats.isFile()) {
    throw new Error('Selected path is not a regular file')
  }

  const rawExt = extname(filePath)
  const extension = rawExt ? rawExt.slice(1).toLowerCase() : 'unknown'
  const sampleHash = await computeSampleSha256(filePath, fileStats.size)

  return {
    filePath,
    fileName: basename(filePath),
    extension,
    sizeBytes: fileStats.size,
    formattedSize: formatBytes(fileStats.size),
    sampleHash,
    lastModifiedIso: fileStats.mtime.toISOString()
  }
}
