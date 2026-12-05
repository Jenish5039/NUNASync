import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { computeSampleSha256, formatBytes, inspectMovieFile } from './mediaFileInspector'

describe('formatBytes', () => {
  it('formats small byte counts without decimals', () => {
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1023)).toBe('1023 B')
  })

  it('formats KB, MB, and GB accurately', () => {
    expect(formatBytes(1024)).toBe('1.00 KB')
    expect(formatBytes(1024 * 1024 * 2.5)).toBe('2.50 MB')
    expect(formatBytes(1024 ** 3 * 4)).toBe('4.00 GB')
  })

  it('rejects negative or non-finite values', () => {
    expect(() => formatBytes(-1)).toThrow(RangeError)
    expect(() => formatBytes(Number.NaN)).toThrow(RangeError)
  })
})

describe('inspectMovieFile', () => {
  const tempDirs: string[] = []

  afterEach(async () => {
    await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
  })

  it('returns metadata and deterministic sampleHash for a regular file', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nunasync-test-'))
    tempDirs.push(dir)

    const moviePath = join(dir, 'Sample.Movie.MKV')
    await writeFile(moviePath, 'fake-video-bytes')

    const metadata = await inspectMovieFile(moviePath)
    expect(metadata.filePath).toBe(moviePath)
    expect(metadata.fileName).toBe('Sample.Movie.MKV')
    expect(metadata.extension).toBe('mkv')
    expect(metadata.sizeBytes).toBe(16)
    expect(metadata.formattedSize).toBe('16 B')
    expect(metadata.sampleHash).toMatch(/^[0-9a-f]{64}$/)
    expect(Number.isNaN(Date.parse(metadata.lastModifiedIso))).toBe(false)
  })

  it('distinguishes same-size files whose middle slice differs', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nunasync-hash-'))
    tempDirs.push(dir)

    const size = 256 * 1024
    const bufA = Buffer.alloc(size, 1)
    const bufB = Buffer.alloc(size, 1)
    bufB[Math.floor(size / 2)] = 99

    const fileA = join(dir, 'a.mp4')
    const fileB = join(dir, 'b.mp4')
    await writeFile(fileA, bufA)
    await writeFile(fileB, bufB)

    const hashA = await computeSampleSha256(fileA, size)
    const hashB = await computeSampleSha256(fileB, size)
    expect(hashA).not.toBe(hashB)
  })

  it('rejects directories', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'nunasync-dir-'))
    tempDirs.push(dir)

    await expect(inspectMovieFile(dir)).rejects.toThrow('not a regular file')
  })
})
