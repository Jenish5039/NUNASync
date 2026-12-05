import { describe, expect, it } from 'vitest'
import { parseP2PMessage } from '../../../../../../shared/protocol/p2p'
import {
  buildIceServersConfig,
  extractIceCandidateType,
  isPolitePeer,
  toWebSocketSignalingUrl
} from './webrtcHelpers'

describe('webrtcHelpers', () => {
  it('breaks offer collisions deterministically via participant ID order', () => {
    expect(isPolitePeer('peer-aaaa', 'peer-bbbb')).toBe(true)
    expect(isPolitePeer('peer-bbbb', 'peer-aaaa')).toBe(false)
  })

  it('extracts ICE candidate types from SDP lines', () => {
    expect(
      extractIceCandidateType('candidate:1 1 UDP 2122252543 192.168.1.5 50000 typ host')
    ).toBe('host')
    expect(
      extractIceCandidateType('candidate:2 1 UDP 1686052863 203.0.113.9 50001 typ srflx raddr 192.168.1.5')
    ).toBe('srflx')
    expect(
      extractIceCandidateType('candidate:3 1 UDP 41885439 198.51.100.2 3478 typ relay')
    ).toBe('relay')
    expect(extractIceCandidateType('invalid line')).toBe('unknown')
  })

  it('builds STUN-only or STUN+TURN ICE configs', () => {
    const stunOnly = buildIceServersConfig()
    expect(stunOnly).toHaveLength(1)

    const withTurn = buildIceServersConfig({
      urls: 'turn:turn.example.com:3478',
      username: 'u1',
      credential: 'p1'
    })
    expect(withTurn).toHaveLength(2)
    expect(withTurn[1]).toEqual({
      urls: 'turn:turn.example.com:3478',
      username: 'u1',
      credential: 'p1'
    })
  })

  it('converts HTTP/HTTPS signaling URLs into normalized WebSocket URLs', () => {
    expect(toWebSocketSignalingUrl('http://127.0.0.1:8787/', 'k7m9p3tx')).toBe(
      'ws://127.0.0.1:8787/ws?code=K7M9-P3TX'
    )
    expect(toWebSocketSignalingUrl('https://signal.example.com', 'k7m9-p3tx')).toBe(
      'wss://signal.example.com/ws?code=K7M9-P3TX'
    )
    expect(() => toWebSocketSignalingUrl('http://127.0.0.1:8787', 'bad')).toThrow()
  })

  it('validates v1 P2P ping/pong messages', () => {
    expect(
      parseP2PMessage(JSON.stringify({ v: 1, type: 'ping', id: 'p1', sentAtMs: 100 }))
    ).toEqual({ v: 1, type: 'ping', id: 'p1', sentAtMs: 100 })

    expect(
      parseP2PMessage(
        JSON.stringify({
          v: 1,
          type: 'pong',
          id: 'p1',
          echoSentAtMs: 100,
          respondedAtMs: 120
        })
      )
    ).toEqual({
      v: 1,
      type: 'pong',
      id: 'p1',
      echoSentAtMs: 100,
      respondedAtMs: 120
    })

    expect(parseP2PMessage(JSON.stringify({ v: 2, type: 'ping', id: 'p1' }))).toBeNull()
    expect(parseP2PMessage('not-json')).toBeNull()
  })
})
