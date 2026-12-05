import {
  SIGNALING_PROTOCOL_VERSION,
  type ClientToServerSignalingMessage,
  type IceCandidatePayload,
  type SdpPayload
} from '../../../shared/protocol/signaling'

export const MAX_SIGNALING_MESSAGE_BYTES = 64 * 1024

export type SignalingValidationResult =
  | { ok: true; message: ClientToServerSignalingMessage }
  | { ok: false; code: string; error: string }

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

export function parseClientSignalingMessage(
  raw: string | ArrayBuffer
): SignalingValidationResult {
  const text =
    typeof raw === 'string' ? raw : textDecoder.decode(new Uint8Array(raw))

  if (textEncoder.encode(text).byteLength > MAX_SIGNALING_MESSAGE_BYTES) {
    return {
      ok: false,
      code: 'PAYLOAD_TOO_LARGE',
      error: `Signaling message exceeds ${MAX_SIGNALING_MESSAGE_BYTES} byte limit`
    }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return {
      ok: false,
      code: 'INVALID_JSON',
      error: 'Signaling message must be valid JSON'
    }
  }

  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      code: 'INVALID_ENVELOPE',
      error: 'Signaling message must be a JSON object'
    }
  }

  if (parsed.v !== SIGNALING_PROTOCOL_VERSION) {
    return {
      ok: false,
      code: 'UNSUPPORTED_VERSION',
      error: `Expected signaling protocol version ${SIGNALING_PROTOCOL_VERSION}`
    }
  }

  if (parsed.type === 'ping') {
    return {
      ok: true,
      message: { v: SIGNALING_PROTOCOL_VERSION, type: 'ping' }
    }
  }

  if (typeof parsed.to !== 'string' || parsed.to.trim().length === 0) {
    return {
      ok: false,
      code: 'MISSING_TARGET',
      error: 'Target participant ID ("to") is required'
    }
  }

  const to = parsed.to.trim()

  if (parsed.type === 'sdp_offer' || parsed.type === 'sdp_answer') {
    const expectedSdpType = parsed.type === 'sdp_offer' ? 'offer' : 'answer'
    const sdp = parseSdpPayload(parsed.payload, expectedSdpType)
    if (!sdp) {
      return {
        ok: false,
        code: 'INVALID_SDP',
        error: `Invalid ${parsed.type} payload`
      }
    }

    return {
      ok: true,
      message: {
        v: SIGNALING_PROTOCOL_VERSION,
        type: parsed.type,
        to,
        payload: sdp
      }
    }
  }

  if (parsed.type === 'ice_candidate') {
    const candidate = parseIceCandidatePayload(parsed.payload)
    if (!candidate) {
      return {
        ok: false,
        code: 'INVALID_ICE_CANDIDATE',
        error: 'Invalid ice_candidate payload'
      }
    }

    return {
      ok: true,
      message: {
        v: SIGNALING_PROTOCOL_VERSION,
        type: 'ice_candidate',
        to,
        payload: candidate
      }
    }
  }

  return {
    ok: false,
    code: 'UNKNOWN_TYPE',
    error: `Unsupported signaling message type: ${String(parsed.type)}`
  }
}

function parseSdpPayload(
  raw: unknown,
  expectedType: 'offer' | 'answer'
): SdpPayload | null {
  if (!isPlainObject(raw)) {
    return null
  }
  if (raw.type !== expectedType || typeof raw.sdp !== 'string' || raw.sdp.length === 0) {
    return null
  }
  return {
    type: expectedType,
    sdp: raw.sdp
  }
}

function parseIceCandidatePayload(raw: unknown): IceCandidatePayload | null {
  if (!isPlainObject(raw) || typeof raw.candidate !== 'string') {
    return null
  }

  const result: IceCandidatePayload = {
    candidate: raw.candidate
  }

  if (raw.sdpMid !== undefined) {
    if (raw.sdpMid !== null && typeof raw.sdpMid !== 'string') {
      return null
    }
    result.sdpMid = raw.sdpMid
  }

  if (raw.sdpMLineIndex !== undefined) {
    if (
      raw.sdpMLineIndex !== null &&
      (typeof raw.sdpMLineIndex !== 'number' || !Number.isInteger(raw.sdpMLineIndex))
    ) {
      return null
    }
    result.sdpMLineIndex = raw.sdpMLineIndex
  }

  if (raw.usernameFragment !== undefined) {
    if (raw.usernameFragment !== null && typeof raw.usernameFragment !== 'string') {
      return null
    }
    result.usernameFragment = raw.usernameFragment
  }

  return result
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}
