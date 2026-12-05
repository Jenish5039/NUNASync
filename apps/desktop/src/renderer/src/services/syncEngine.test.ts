import { describe, expect, it } from 'vitest'
import { P2P_PROTOCOL_VERSION, parseP2PMessage } from '../../../../../../shared/protocol/p2p'
import {
  DRIFT_CORRECTION_COOLDOWN_MS,
  EchoGuard,
  SyncEngine,
  compareMediaCompatibility,
  evaluateDriftCorrection
} from './syncEngine'

describe('SyncEngine (Lamport clocks & conflict resolution)', () => {
  it('converges deterministically when two peers issue simultaneous commands', () => {
    const peerA = new SyncEngine()
    const peerB = new SyncEngine()

    // Both issue at lamportClock=1 simultaneously; "peer-b" > "peer-a" breaks the tie.
    const cmdA = peerA.createLocalCommand('peer-a', 'pause', 100, 'cmd-a', 1000)
    const cmdB = peerB.createLocalCommand('peer-b', 'seek', 250, 'cmd-b', 1001)

    expect(peerA.receiveRemoteCommand(cmdB)).toEqual({ apply: true, command: cmdB })
    expect(peerB.receiveRemoteCommand(cmdA)).toEqual({ apply: false, reason: 'superseded' })

    expect(peerA.getLastOrder()).toEqual({ lamportClock: 1, actorId: 'peer-b' })
    expect(peerB.getLastOrder()).toEqual({ lamportClock: 1, actorId: 'peer-b' })
  })

  it('deduplicates repeated commandIds and advances Lamport clock', () => {
    const engine = new SyncEngine()
    const cmd = {
      v: P2P_PROTOCOL_VERSION,
      type: 'playback_command' as const,
      commandId: 'dup-1',
      actorId: 'peer-z',
      lamportClock: 5,
      action: 'play' as const,
      targetTimeSec: 42,
      issuedAtMs: 5000
    }

    expect(engine.receiveRemoteCommand(cmd)).toEqual({ apply: true, command: cmd })
    expect(engine.getLamportClock()).toBe(6)
    expect(engine.receiveRemoteCommand(cmd)).toEqual({ apply: false, reason: 'duplicate' })
  })

  it('applies sync_snapshot when joining fresh', () => {
    const host = new SyncEngine()
    host.createLocalCommand('peer-a', 'play', 120, 'c1', 1000)
    const snapshot = host.createSnapshot('peer-a', 'playing', 125, 2000)

    const joiner = new SyncEngine()
    expect(joiner.receiveSnapshot(snapshot)).toEqual({ apply: true })
    expect(joiner.getLastOrder()).toEqual({ lamportClock: 1, actorId: 'peer-a' })
  })
})

describe('compareMediaCompatibility', () => {
  const local = {
    fileName: 'Film.mkv',
    extension: 'mkv',
    sizeBytes: 1_500_000,
    sampleHash: 'abc123',
    durationSec: 3600
  }

  it('verifies exact matches and warns on differing files or durations', () => {
    expect(
      compareMediaCompatibility(local, [
        {
          v: 1,
          type: 'media_info',
          actorId: 'peer-2',
          fileName: 'RenamedFilm.mkv',
          extension: 'mkv',
          sizeBytes: 1_500_000,
          sampleHash: 'abc123',
          durationSec: 3601
        }
      ]).status
    ).toBe('match')

    expect(
      compareMediaCompatibility(local, [
        {
          v: 1,
          type: 'media_info',
          actorId: 'peer-2',
          fileName: 'Film.mkv',
          extension: 'mkv',
          sizeBytes: 900_000,
          sampleHash: 'different',
          durationSec: 3600
        }
      ]).status
    ).toBe('different_file')

    expect(
      compareMediaCompatibility(local, [
        {
          v: 1,
          type: 'media_info',
          actorId: 'peer-2',
          fileName: 'Film.mkv',
          extension: 'mkv',
          sizeBytes: 1_500_000,
          sampleHash: 'abc123',
          durationSec: 3500
        }
      ]).status
    ).toBe('duration_mismatch')
  })
})

describe('evaluateDriftCorrection & EchoGuard', () => {
  it('ignores tiny jitter inside drift tolerance and corrects larger drift with RTT compensation', () => {
    const withinTolerance = evaluateDriftCorrection({
      localActorId: 'peer-b',
      localStatus: 'playing',
      localTimeSec: 100,
      lastOrder: { lamportClock: 2, actorId: 'peer-a' },
      remoteReports: [
        {
          v: 1,
          type: 'playback_state',
          actorId: 'peer-a',
          lamportClock: 2,
          status: 'playing',
          timeSec: 101,
          lengthSec: 500,
          sentAtMs: 1000
        }
      ],
      peerRttsMs: { 'peer-a': 100 },
      lastCorrectionAtMs: 0,
      nowMs: 10_000
    })
    expect(withinTolerance.action).toBe('none')

    const largeDrift = evaluateDriftCorrection({
      localActorId: 'peer-b',
      localStatus: 'playing',
      localTimeSec: 100,
      lastOrder: { lamportClock: 2, actorId: 'peer-a' },
      remoteReports: [
        {
          v: 1,
          type: 'playback_state',
          actorId: 'peer-a',
          lamportClock: 2,
          status: 'playing',
          timeSec: 105,
          lengthSec: 500,
          sentAtMs: 1000
        }
      ],
      peerRttsMs: { 'peer-a': 200 }, // +0.1s one-way -> 105.1s -> rounds to 105
      lastCorrectionAtMs: 0,
      nowMs: 10_000
    })
    expect(largeDrift.action).toBe('seek')
    expect(largeDrift.targetTimeSec).toBe(105)
  })

  it('respects cooldown and reference-clock ownership to prevent seek loops', () => {
    const referenceSelf = evaluateDriftCorrection({
      localActorId: 'peer-a',
      localStatus: 'playing',
      localTimeSec: 100,
      lastOrder: { lamportClock: 2, actorId: 'peer-a' },
      remoteReports: [
        {
          v: 1,
          type: 'playback_state',
          actorId: 'peer-b',
          lamportClock: 2,
          status: 'playing',
          timeSec: 110,
          lengthSec: 500,
          sentAtMs: 1000
        }
      ],
      peerRttsMs: {},
      lastCorrectionAtMs: 0,
      nowMs: 10_000
    })
    expect(referenceSelf.action).toBe('none')

    const cooledDown = evaluateDriftCorrection({
      localActorId: 'peer-b',
      localStatus: 'playing',
      localTimeSec: 100,
      lastOrder: { lamportClock: 2, actorId: 'peer-a' },
      remoteReports: [
        {
          v: 1,
          type: 'playback_state',
          actorId: 'peer-a',
          lamportClock: 2,
          status: 'playing',
          timeSec: 110,
          lengthSec: 500,
          sentAtMs: 1000
        }
      ],
      peerRttsMs: {},
      lastCorrectionAtMs: 9_000,
      nowMs: 9_000 + DRIFT_CORRECTION_COOLDOWN_MS - 500
    })
    expect(cooledDown.action).toBe('none')
  })

  it('validates extended P2P playback messages and EchoGuard window', () => {
    const guard = new EchoGuard()
    guard.markRemoteApplied(1000, 1500)
    expect(guard.isSuppressed(1500)).toBe(true)
    expect(guard.isSuppressed(2600)).toBe(false)

    const parsed = parseP2PMessage(
      JSON.stringify({
        v: 1,
        type: 'playback_command',
        commandId: 'c1',
        actorId: 'peer-1',
        lamportClock: 3,
        action: 'seek',
        targetTimeSec: 88,
        issuedAtMs: 1234
      })
    )
    expect(parsed).toMatchObject({ type: 'playback_command', action: 'seek', targetTimeSec: 88 })
  })
})
