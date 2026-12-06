import { describe, expect, it } from 'vitest'
import {
  createIdlePlaybackSnapshot,
  encodeAgentCommand,
  normalizePlaybackState,
  parseAgentMessage,
  parseLocalPlaybackEvent
} from './agentCodec'

describe('agentCodec', () => {
  it('encodes NDJSON commands with trailing newline', () => {
    const line = encodeAgentCommand('cmd-1', 'seek', { seconds: 90 })
    expect(line.endsWith('\n')).toBe(true)
    expect(JSON.parse(line)).toEqual({
      id: 'cmd-1',
      type: 'seek',
      payload: { seconds: 90 }
    })
  })

  it('parses response and event messages and ignores invalid lines', () => {
    expect(parseAgentMessage('')).toBeNull()
    expect(parseAgentMessage('not json')).toBeNull()

    const response = parseAgentMessage(
      JSON.stringify({ kind: 'response', id: '1', ok: true, data: { status: 'paused' } })
    )
    expect(response).toEqual({
      kind: 'response',
      id: '1',
      ok: true,
      data: { status: 'paused' },
      error: undefined
    })

    const event = parseAgentMessage(
      JSON.stringify({ kind: 'event', event: 'playback_state', data: { time_sec: 12 } })
    )
    expect(event).toEqual({
      kind: 'event',
      event: 'playback_state',
      data: { time_sec: 12 }
    })
  })

  it('normalizes playback state and preserves lastLocalEvent', () => {
    const previous = {
      ...createIdlePlaybackSnapshot(),
      lastLocalEvent: {
        type: 'pause' as const,
        timeSec: 10,
        detectedAtIso: '2026-12-05T12:00:00.000Z'
      }
    }

    const next = normalizePlaybackState(
      {
        vlc_running: true,
        embedded: true,
        status: 'playing',
        time_sec: 44,
        length_sec: 180,
        position: 0.244,
        rate: 1.0,
        volume: 85,
        muted: false,
        loaded_file_path: '/movies/demo.mkv'
      },
      previous
    )

    expect(next.agentConnected).toBe(true)
    expect(next.vlcRunning).toBe(true)
    expect(next.embedded).toBe(true)
    expect(next.volume).toBe(85)
    expect(next.muted).toBe(false)
    expect(next.status).toBe('playing')
    expect(next.timeSec).toBe(44)
    expect(next.lengthSec).toBe(180)
    expect(next.loadedFilePath).toBe('/movies/demo.mkv')
    expect(next.lastLocalEvent).toEqual(previous.lastLocalEvent)
  })

  it('parses valid local playback events only', () => {
    expect(
      parseLocalPlaybackEvent({ type: 'seek', time_sec: 75 }, '2026-12-05T12:00:00.000Z')
    ).toEqual({
      type: 'seek',
      timeSec: 75,
      detectedAtIso: '2026-12-05T12:00:00.000Z'
    })

    expect(parseLocalPlaybackEvent({ type: 'unknown', time_sec: 10 })).toBeNull()
  })
})
