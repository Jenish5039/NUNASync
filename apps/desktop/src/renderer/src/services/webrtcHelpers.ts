import { normalizePairingCode } from '../../../../../../shared/protocol/signaling'

export type IceCandidateKind = 'host' | 'srflx' | 'prflx' | 'relay' | 'unknown'

export interface TurnServerConfig {
  urls: string
  username?: string
  credential?: string
  forceRelay?: boolean
}

export const DEFAULT_STUN_URLS = [
  'stun:stun.cloudflare.com:3478',
  'stun:stun.l.google.com:19302'
] as const

/**
 * Deterministic tie-breaker for WebRTC offer collisions ("glare").
 * Lexicographically smaller participant ID yields as the polite peer.
 */
export function isPolitePeer(localParticipantId: string, remoteParticipantId: string): boolean {
  return localParticipantId < remoteParticipantId
}

/**
 * Extracts the candidate type ("host", "srflx", "prflx", "relay") from an SDP ICE line.
 */
export function extractIceCandidateType(candidateLine: string): IceCandidateKind {
  const match = /\btyp\s+(host|srflx|prflx|relay)\b/i.exec(candidateLine)
  if (!match) {
    return 'unknown'
  }
  return match[1].toLowerCase() as IceCandidateKind
}

export function buildIceServersConfig(turn?: TurnServerConfig): RTCIceServer[] {
  const servers: RTCIceServer[] = [
    { urls: [...DEFAULT_STUN_URLS] }
  ]

  const trimmedTurnUrl = turn?.urls.trim()
  if (trimmedTurnUrl) {
    const turnEntry: RTCIceServer = { urls: trimmedTurnUrl }
    if (turn?.username?.trim()) {
      turnEntry.username = turn.username.trim()
    }
    if (turn?.credential) {
      turnEntry.credential = turn.credential
    }
    servers.push(turnEntry)
  }

  return servers
}

export function toWebSocketSignalingUrl(baseHttpUrl: string, rawCode: string): string {
  const normalizedCode = normalizePairingCode(rawCode)
  if (!normalizedCode) {
    throw new Error('Invalid pairing code. Expected 8 characters like K7M9-P3TX.')
  }

  let parsed: URL
  try {
    parsed = new URL(baseHttpUrl.trim())
  } catch {
    throw new Error('Invalid signaling server URL.')
  }

  if (parsed.protocol === 'https:') {
    parsed.protocol = 'wss:'
  } else if (parsed.protocol === 'http:') {
    parsed.protocol = 'ws:'
  } else if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
    throw new Error(`Unsupported signaling URL protocol: ${parsed.protocol}`)
  }

  parsed.pathname = '/ws'
  parsed.search = ''
  parsed.searchParams.set('code', normalizedCode)
  return parsed.toString()
}
