import { describe, expect, it } from 'vitest'
import {
  MAX_SIGNALING_MESSAGE_BYTES,
  parseClientSignalingMessage
} from '../src/validation'

describe('parseClientSignalingMessage', () => {
  it('accepts valid sdp_offer, sdp_answer, ice_candidate, and ping messages', () => {
    expect(
      parseClientSignalingMessage(JSON.stringify({ v: 1, type: 'ping' }))
    ).toEqual({
      ok: true,
      message: { v: 1, type: 'ping' }
    })

    expect(
      parseClientSignalingMessage(
        JSON.stringify({
          v: 1,
          type: 'sdp_offer',
          to: 'peer-1234',
          payload: { type: 'offer', sdp: 'v=0\r\no=- 123 2 IN IP4 127.0.0.1\r\n' }
        })
      )
    ).toMatchObject({
      ok: true,
      message: { v: 1, type: 'sdp_offer', to: 'peer-1234' }
    })

    expect(
      parseClientSignalingMessage(
        JSON.stringify({
          v: 1,
          type: 'ice_candidate',
          to: 'peer-1234',
          payload: {
            candidate: 'candidate:1 1 UDP 2122252543 192.168.1.10 54321 typ host',
            sdpMid: '0',
            sdpMLineIndex: 0
          }
        })
      )
    ).toMatchObject({
      ok: true,
      message: { v: 1, type: 'ice_candidate', to: 'peer-1234' }
    })
  })

  it('rejects oversized payloads to prevent video/file relay abuse', () => {
    const oversized = JSON.stringify({
      v: 1,
      type: 'sdp_offer',
      to: 'peer-1',
      payload: { type: 'offer', sdp: 'x'.repeat(MAX_SIGNALING_MESSAGE_BYTES + 100) }
    })

    const result = parseClientSignalingMessage(oversized)
    expect(result).toMatchObject({ ok: false, code: 'PAYLOAD_TOO_LARGE' })
  })

  it('rejects unsupported protocol versions and mismatched SDP types', () => {
    expect(
      parseClientSignalingMessage(JSON.stringify({ v: 99, type: 'ping' }))
    ).toMatchObject({ ok: false, code: 'UNSUPPORTED_VERSION' })

    expect(
      parseClientSignalingMessage(
        JSON.stringify({
          v: 1,
          type: 'sdp_offer',
          to: 'peer-2',
          payload: { type: 'answer', sdp: 'v=0' }
        })
      )
    ).toMatchObject({ ok: false, code: 'INVALID_SDP' })
  })

  it('rejects missing target participant IDs and malformed JSON', () => {
    expect(parseClientSignalingMessage('{bad')).toMatchObject({
      ok: false,
      code: 'INVALID_JSON'
    })

    expect(
      parseClientSignalingMessage(
        JSON.stringify({
          v: 1,
          type: 'ice_candidate',
          payload: { candidate: 'abc' }
        })
      )
    ).toMatchObject({ ok: false, code: 'MISSING_TARGET' })
  })
})
