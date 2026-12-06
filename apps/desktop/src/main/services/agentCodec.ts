import type { LocalPlaybackEvent, PlaybackStateSnapshot, VlcPlaybackStatus } from '../../shared/ipc'

export interface AgentResponseMessage {
  kind: 'response'
  id: string
  ok: boolean
  data?: Record<string, unknown>
  error?: string
}

export interface AgentEventMessage {
  kind: 'event'
  event: string
  data?: Record<string, unknown>
}

export type AgentMessage = AgentResponseMessage | AgentEventMessage

export function encodeAgentCommand(
  id: string,
  type: string,
  payload?: Record<string, unknown>
): string {
  return JSON.stringify(payload ? { id, type, payload } : { id, type }) + '\n'
}

export function parseAgentMessage(line: string): AgentMessage | null {
  const trimmed = line.trim()
  if (!trimmed) {
    return null
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return null
  }

  if (!parsed || typeof parsed !== 'object') {
    return null
  }

  const record = parsed as Record<string, unknown>
  if (record.kind === 'response' && typeof record.id === 'string') {
    return {
      kind: 'response',
      id: record.id,
      ok: Boolean(record.ok),
      data: isPlainObject(record.data) ? record.data : undefined,
      error: typeof record.error === 'string' ? record.error : undefined
    }
  }

  if (record.kind === 'event' && typeof record.event === 'string') {
    return {
      kind: 'event',
      event: record.event,
      data: isPlainObject(record.data) ? record.data : undefined
    }
  }

  return null
}

export function normalizePlaybackState(
  raw: Record<string, unknown>,
  previous: PlaybackStateSnapshot
): PlaybackStateSnapshot {
  const rawStatus = raw.status
  const status: VlcPlaybackStatus =
    rawStatus === 'playing' || rawStatus === 'paused' || rawStatus === 'stopped'
      ? rawStatus
      : 'stopped'

  return {
    agentConnected: true,
    vlcRunning: Boolean(raw.vlc_running),
    embedded: Boolean(raw.embedded),
    status,
    timeSec: toNonNegativeInt(raw.time_sec),
    lengthSec: toNonNegativeInt(raw.length_sec),
    position: clamp01(typeof raw.position === 'number' ? raw.position : 0),
    rate: typeof raw.rate === 'number' && raw.rate > 0 ? raw.rate : 1,
    volume: typeof raw.volume === 'number' && Number.isFinite(raw.volume)
      ? Math.min(100, Math.max(0, Math.round(raw.volume)))
      : 100,
    muted: Boolean(raw.muted),
    loadedFilePath:
      typeof raw.loaded_file_path === 'string' ? raw.loaded_file_path : null,
    lastLocalEvent: previous.lastLocalEvent,
    error: null
  }
}

export function parseLocalPlaybackEvent(
  raw: Record<string, unknown>,
  detectedAtIso = new Date().toISOString()
): LocalPlaybackEvent | null {
  const type = raw.type
  if (type !== 'play' && type !== 'pause' && type !== 'seek') {
    return null
  }

  return {
    type,
    timeSec: toNonNegativeInt(raw.time_sec),
    detectedAtIso
  }
}

export function createIdlePlaybackSnapshot(error: string | null = null): PlaybackStateSnapshot {
  return {
    agentConnected: false,
    vlcRunning: false,
    embedded: false,
    status: 'stopped',
    timeSec: 0,
    lengthSec: 0,
    position: 0,
    rate: 1,
    volume: 100,
    muted: false,
    loadedFilePath: null,
    lastLocalEvent: null,
    error
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function toNonNegativeInt(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0
  }
  return Math.max(0, Math.trunc(value))
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) {
    return 0
  }
  return Math.min(1, Math.max(0, value))
}
