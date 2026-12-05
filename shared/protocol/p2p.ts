export const P2P_PROTOCOL_VERSION = 1 as const
export const P2P_DATA_CHANNEL_LABEL = 'nunasync-control'

export type SyncAction = 'play' | 'pause' | 'seek'
export type SyncPlaybackStatus = 'playing' | 'paused' | 'stopped'

export interface CommandOrder {
  lamportClock: number
  actorId: string
}

export interface PlaybackCommandMessage {
  v: typeof P2P_PROTOCOL_VERSION
  type: 'playback_command'
  commandId: string
  actorId: string
  lamportClock: number
  action: SyncAction
  targetTimeSec: number
  issuedAtMs: number
}

export interface PlaybackStateReportMessage {
  v: typeof P2P_PROTOCOL_VERSION
  type: 'playback_state'
  actorId: string
  lamportClock: number
  status: SyncPlaybackStatus
  timeSec: number
  lengthSec: number
  sentAtMs: number
}

export interface MediaInfoMessage {
  v: typeof P2P_PROTOCOL_VERSION
  type: 'media_info'
  actorId: string
  fileName: string
  extension: string
  sizeBytes: number
  sampleHash: string
  durationSec: number | null
}

export interface SyncSnapshotMessage {
  v: typeof P2P_PROTOCOL_VERSION
  type: 'sync_snapshot'
  actorId: string
  lamportClock: number
  lastOrder: CommandOrder
  status: SyncPlaybackStatus
  timeSec: number
  sentAtMs: number
}

export type P2PMessage =
  | {
      v: typeof P2P_PROTOCOL_VERSION
      type: 'ping'
      id: string
      sentAtMs: number
    }
  | {
      v: typeof P2P_PROTOCOL_VERSION
      type: 'pong'
      id: string
      echoSentAtMs: number
      respondedAtMs: number
    }
  | PlaybackCommandMessage
  | PlaybackStateReportMessage
  | MediaInfoMessage
  | SyncSnapshotMessage

export function parseP2PMessage(raw: string): P2PMessage | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }

  if (!isPlainObject(parsed) || parsed.v !== P2P_PROTOCOL_VERSION) {
    return null
  }

  switch (parsed.type) {
    case 'ping':
      if (isNonEmptyString(parsed.id) && isFiniteNumber(parsed.sentAtMs)) {
        return {
          v: P2P_PROTOCOL_VERSION,
          type: 'ping',
          id: parsed.id,
          sentAtMs: parsed.sentAtMs
        }
      }
      return null

    case 'pong':
      if (
        isNonEmptyString(parsed.id) &&
        isFiniteNumber(parsed.echoSentAtMs) &&
        isFiniteNumber(parsed.respondedAtMs)
      ) {
        return {
          v: P2P_PROTOCOL_VERSION,
          type: 'pong',
          id: parsed.id,
          echoSentAtMs: parsed.echoSentAtMs,
          respondedAtMs: parsed.respondedAtMs
        }
      }
      return null

    case 'playback_command':
      if (
        isNonEmptyString(parsed.commandId) &&
        isNonEmptyString(parsed.actorId) &&
        isNonNegativeInteger(parsed.lamportClock) &&
        (parsed.action === 'play' || parsed.action === 'pause' || parsed.action === 'seek') &&
        isNonNegativeFinite(parsed.targetTimeSec) &&
        isFiniteNumber(parsed.issuedAtMs)
      ) {
        return {
          v: P2P_PROTOCOL_VERSION,
          type: 'playback_command',
          commandId: parsed.commandId,
          actorId: parsed.actorId,
          lamportClock: parsed.lamportClock,
          action: parsed.action,
          targetTimeSec: parsed.targetTimeSec,
          issuedAtMs: parsed.issuedAtMs
        }
      }
      return null

    case 'playback_state':
      if (
        isNonEmptyString(parsed.actorId) &&
        isNonNegativeInteger(parsed.lamportClock) &&
        isSyncStatus(parsed.status) &&
        isNonNegativeFinite(parsed.timeSec) &&
        isNonNegativeFinite(parsed.lengthSec) &&
        isFiniteNumber(parsed.sentAtMs)
      ) {
        return {
          v: P2P_PROTOCOL_VERSION,
          type: 'playback_state',
          actorId: parsed.actorId,
          lamportClock: parsed.lamportClock,
          status: parsed.status,
          timeSec: parsed.timeSec,
          lengthSec: parsed.lengthSec,
          sentAtMs: parsed.sentAtMs
        }
      }
      return null

    case 'media_info':
      if (
        isNonEmptyString(parsed.actorId) &&
        isNonEmptyString(parsed.fileName) &&
        typeof parsed.extension === 'string' &&
        isNonNegativeFinite(parsed.sizeBytes) &&
        isNonEmptyString(parsed.sampleHash) &&
        (parsed.durationSec === null || isNonNegativeFinite(parsed.durationSec))
      ) {
        return {
          v: P2P_PROTOCOL_VERSION,
          type: 'media_info',
          actorId: parsed.actorId,
          fileName: parsed.fileName,
          extension: parsed.extension,
          sizeBytes: parsed.sizeBytes,
          sampleHash: parsed.sampleHash,
          durationSec: parsed.durationSec
        }
      }
      return null

    case 'sync_snapshot':
      if (
        isNonEmptyString(parsed.actorId) &&
        isNonNegativeInteger(parsed.lamportClock) &&
        isPlainObject(parsed.lastOrder) &&
        isNonNegativeInteger(parsed.lastOrder.lamportClock) &&
        typeof parsed.lastOrder.actorId === 'string' &&
        isSyncStatus(parsed.status) &&
        isNonNegativeFinite(parsed.timeSec) &&
        isFiniteNumber(parsed.sentAtMs)
      ) {
        return {
          v: P2P_PROTOCOL_VERSION,
          type: 'sync_snapshot',
          actorId: parsed.actorId,
          lamportClock: parsed.lamportClock,
          lastOrder: {
            lamportClock: parsed.lastOrder.lamportClock,
            actorId: parsed.lastOrder.actorId
          },
          status: parsed.status,
          timeSec: parsed.timeSec,
          sentAtMs: parsed.sentAtMs
        }
      }
      return null

    default:
      return null
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isNonNegativeFinite(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0
}

function isNonNegativeInteger(value: unknown): value is number {
  return isNonNegativeFinite(value) && Number.isInteger(value)
}

function isSyncStatus(value: unknown): value is SyncPlaybackStatus {
  return value === 'playing' || value === 'paused' || value === 'stopped'
}
