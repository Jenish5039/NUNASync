export const SIGNALING_PROTOCOL_VERSION = 1 as const

// 32 unambiguous uppercase characters (excludes 0, O, 1, I to prevent manual entry mistakes).
export const PAIRING_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const PAIRING_CODE_LENGTH = 8

const PAIRING_CODE_CHAR_SET = new Set(PAIRING_CODE_ALPHABET.split(''))

/**
 * Normalizes user-entered pairing codes (e.g. "k7m9 p3tx") into canonical "XXXX-XXXX" form,
 * or returns null if the input does not match the 8-character alphabet.
 */
export function normalizePairingCode(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase().replace(/[\s-]+/g, '')
  if (cleaned.length !== PAIRING_CODE_LENGTH) {
    return null
  }

  for (const ch of cleaned) {
    if (!PAIRING_CODE_CHAR_SET.has(ch)) {
      return null
    }
  }

  return `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`
}

export interface CreateSessionResponse {
  code: string
  expiresAt: string
  protocolVersion: typeof SIGNALING_PROTOCOL_VERSION
}

export interface SdpPayload {
  type: 'offer' | 'answer'
  sdp: string
}

export interface IceCandidatePayload {
  candidate: string
  sdpMid?: string | null
  sdpMLineIndex?: number | null
  usernameFragment?: string | null
}

export type ClientToServerSignalingMessage =
  | {
      v: typeof SIGNALING_PROTOCOL_VERSION
      type: 'sdp_offer'
      to: string
      payload: SdpPayload
    }
  | {
      v: typeof SIGNALING_PROTOCOL_VERSION
      type: 'sdp_answer'
      to: string
      payload: SdpPayload
    }
  | {
      v: typeof SIGNALING_PROTOCOL_VERSION
      type: 'ice_candidate'
      to: string
      payload: IceCandidatePayload
    }
  | {
      v: typeof SIGNALING_PROTOCOL_VERSION
      type: 'ping'
    }

export type ServerToClientSignalingMessage =
  | {
      v: typeof SIGNALING_PROTOCOL_VERSION
      type: 'welcome'
      code: string
      participantId: string
      peers: string[]
      expiresAt: string
    }
  | {
      v: typeof SIGNALING_PROTOCOL_VERSION
      type: 'peer_joined'
      participantId: string
    }
  | {
      v: typeof SIGNALING_PROTOCOL_VERSION
      type: 'peer_left'
      participantId: string
    }
  | {
      v: typeof SIGNALING_PROTOCOL_VERSION
      type: 'sdp_offer'
      from: string
      to: string
      payload: SdpPayload
    }
  | {
      v: typeof SIGNALING_PROTOCOL_VERSION
      type: 'sdp_answer'
      from: string
      to: string
      payload: SdpPayload
    }
  | {
      v: typeof SIGNALING_PROTOCOL_VERSION
      type: 'ice_candidate'
      from: string
      to: string
      payload: IceCandidatePayload
    }
  | {
      v: typeof SIGNALING_PROTOCOL_VERSION
      type: 'pong'
    }
  | {
      v: typeof SIGNALING_PROTOCOL_VERSION
      type: 'error'
      code: string
      message: string
    }
