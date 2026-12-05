import {
  P2P_PROTOCOL_VERSION,
  type CommandOrder,
  type MediaInfoMessage,
  type PlaybackCommandMessage,
  type PlaybackStateReportMessage,
  type SyncAction,
  type SyncPlaybackStatus,
  type SyncSnapshotMessage
} from '../../../../../../shared/protocol/p2p'

// Experimental initial drift thresholds for VLC HTTP integer-second polling + P2P RTT.
export const DRIFT_TOLERANCE_SEC = 1.5
export const DRIFT_CORRECTION_COOLDOWN_MS = 4_000
export const DEFAULT_ECHO_GUARD_WINDOW_MS = 1_500
const MAX_SEEN_COMMAND_IDS = 500

export interface LocalMediaSummary {
  fileName: string
  extension: string
  sizeBytes: number
  sampleHash: string
  durationSec: number | null
}

export interface MediaCompatibilityReport {
  status: 'no_local_file' | 'waiting_for_peer' | 'match' | 'different_file' | 'duration_mismatch'
  summary: string
  mismatchedPeers: string[]
}

export interface DriftCorrectionDecision {
  action: 'none' | 'seek' | 'play' | 'pause'
  targetTimeSec: number
  driftSec: number
  referenceActorId: string | null
  reason: string
}

export function compareOrders(a: CommandOrder, b: CommandOrder): number {
  if (a.lamportClock !== b.lamportClock) {
    return a.lamportClock - b.lamportClock
  }
  if (a.actorId === b.actorId) {
    return 0
  }
  return a.actorId > b.actorId ? 1 : -1
}

/**
 * Deterministic peer-to-peer command ordering using Lamport clocks,
 * participant-ID tie-breaking, and commandId deduplication.
 */
export class SyncEngine {
  private lamportClock = 0
  private lastOrder: CommandOrder = { lamportClock: 0, actorId: '' }
  private seenQueue: string[] = []
  private seenSet = new Set<string>()

  getLamportClock(): number {
    return this.lamportClock
  }

  getLastOrder(): CommandOrder {
    return { ...this.lastOrder }
  }

  createLocalCommand(
    actorId: string,
    action: SyncAction,
    targetTimeSec: number,
    commandId: string = crypto.randomUUID(),
    issuedAtMs: number = Date.now()
  ): PlaybackCommandMessage {
    this.lamportClock += 1
    this.lastOrder = { lamportClock: this.lamportClock, actorId }
    this.rememberCommandId(commandId)

    return {
      v: P2P_PROTOCOL_VERSION,
      type: 'playback_command',
      commandId,
      actorId,
      lamportClock: this.lamportClock,
      action,
      targetTimeSec: Math.max(0, Math.round(targetTimeSec)),
      issuedAtMs
    }
  }

  receiveRemoteCommand(
    cmd: PlaybackCommandMessage
  ): { apply: true; command: PlaybackCommandMessage } | { apply: false; reason: 'duplicate' | 'superseded' } {
    if (this.seenSet.has(cmd.commandId)) {
      return { apply: false, reason: 'duplicate' }
    }
    this.rememberCommandId(cmd.commandId)

    this.lamportClock = Math.max(this.lamportClock, cmd.lamportClock) + 1
    const incomingOrder: CommandOrder = {
      lamportClock: cmd.lamportClock,
      actorId: cmd.actorId
    }

    if (compareOrders(incomingOrder, this.lastOrder) > 0) {
      this.lastOrder = incomingOrder
      return { apply: true, command: cmd }
    }

    return { apply: false, reason: 'superseded' }
  }

  createSnapshot(
    actorId: string,
    status: SyncPlaybackStatus,
    timeSec: number,
    sentAtMs: number = Date.now()
  ): SyncSnapshotMessage {
    return {
      v: P2P_PROTOCOL_VERSION,
      type: 'sync_snapshot',
      actorId,
      lamportClock: this.lamportClock,
      lastOrder: { ...this.lastOrder },
      status,
      timeSec: Math.max(0, Math.round(timeSec)),
      sentAtMs
    }
  }

  receiveSnapshot(snapshot: SyncSnapshotMessage): { apply: boolean } {
    this.lamportClock = Math.max(this.lamportClock, snapshot.lamportClock) + 1

    const hasNoLocalCommands = this.lastOrder.lamportClock === 0 && this.lastOrder.actorId === ''
    const remoteHasHistory = snapshot.lastOrder.lamportClock > 0

    if (
      (hasNoLocalCommands && remoteHasHistory) ||
      compareOrders(snapshot.lastOrder, this.lastOrder) > 0
    ) {
      this.lastOrder = { ...snapshot.lastOrder }
      return { apply: true }
    }

    return { apply: false }
  }

  reset(): void {
    this.lamportClock = 0
    this.lastOrder = { lamportClock: 0, actorId: '' }
    this.seenQueue = []
    this.seenSet.clear()
  }

  private rememberCommandId(commandId: string): void {
    if (this.seenSet.has(commandId)) {
      return
    }
    this.seenSet.add(commandId)
    this.seenQueue.push(commandId)
    if (this.seenQueue.length > MAX_SEEN_COMMAND_IDS) {
      const oldest = this.seenQueue.shift()
      if (oldest) {
        this.seenSet.delete(oldest)
      }
    }
  }
}

/**
 * Suppresses locally-detected VLC events briefly after a remote sync command is applied
 * so remote actions do not echo back across the DataChannel.
 */
export class EchoGuard {
  private suppressUntilMs = 0

  markRemoteApplied(nowMs: number = Date.now(), windowMs: number = DEFAULT_ECHO_GUARD_WINDOW_MS): void {
    this.suppressUntilMs = Math.max(this.suppressUntilMs, nowMs + windowMs)
  }

  isSuppressed(nowMs: number = Date.now()): boolean {
    return nowMs < this.suppressUntilMs
  }
}

export function compareMediaCompatibility(
  local: LocalMediaSummary | null,
  remotes: MediaInfoMessage[]
): MediaCompatibilityReport {
  if (!local) {
    return {
      status: 'no_local_file',
      summary: 'Select a local movie file to verify compatibility with peers.',
      mismatchedPeers: []
    }
  }

  if (remotes.length === 0) {
    return {
      status: 'waiting_for_peer',
      summary: 'Waiting for connected peer(s) to select a movie file.',
      mismatchedPeers: []
    }
  }

  const durationMismatches: string[] = []
  const fileMismatches: string[] = []

  for (const remote of remotes) {
    if (
      local.durationSec !== null &&
      remote.durationSec !== null &&
      local.durationSec > 0 &&
      remote.durationSec > 0 &&
      Math.abs(local.durationSec - remote.durationSec) > 2
    ) {
      durationMismatches.push(remote.actorId)
    } else if (
      remote.sizeBytes !== local.sizeBytes ||
      remote.sampleHash !== local.sampleHash
    ) {
      fileMismatches.push(remote.actorId)
    }
  }

  if (durationMismatches.length > 0) {
    return {
      status: 'duration_mismatch',
      summary: 'Warning: Movie duration differs by more than 2 seconds from peer.',
      mismatchedPeers: durationMismatches
    }
  }

  if (fileMismatches.length > 0) {
    return {
      status: 'different_file',
      summary: 'Warning: File size or content hash differs (different encode or file).',
      mismatchedPeers: fileMismatches
    }
  }

  return {
    status: 'match',
    summary: 'Exact file match verified (size and sampled SHA-256 match).',
    mismatchedPeers: []
  }
}

export interface DriftEvaluationInput {
  localActorId: string
  localStatus: SyncPlaybackStatus
  localTimeSec: number
  lastOrder: CommandOrder
  remoteReports: PlaybackStateReportMessage[]
  peerRttsMs: Record<string, number | null>
  lastCorrectionAtMs: number
  nowMs?: number
}

/**
 * Evaluates whether the local VLC player has drifted enough from the deterministic
 * reference peer to justify an automatic corrective seek or play/pause alignment.
 */
export function evaluateDriftCorrection(input: DriftEvaluationInput): DriftCorrectionDecision {
  const nowMs = input.nowMs ?? Date.now()

  if (input.remoteReports.length === 0 || !input.localActorId) {
    return {
      action: 'none',
      targetTimeSec: input.localTimeSec,
      driftSec: 0,
      referenceActorId: null,
      reason: 'No remote state reports yet'
    }
  }

  // Deterministic reference peer prevents two peers from simultaneously seeking toward each other.
  const activeActors = [input.localActorId, ...input.remoteReports.map((r) => r.actorId)].sort()
  const lastActor = input.lastOrder.actorId
  const referenceActorId =
    lastActor && activeActors.includes(lastActor) ? lastActor : activeActors[0]

  if (referenceActorId === input.localActorId) {
    return {
      action: 'none',
      targetTimeSec: input.localTimeSec,
      driftSec: 0,
      referenceActorId,
      reason: 'Local peer is reference clock'
    }
  }

  const refReport = input.remoteReports.find((r) => r.actorId === referenceActorId)
  if (!refReport || refReport.status === 'stopped') {
    return {
      action: 'none',
      targetTimeSec: input.localTimeSec,
      driftSec: 0,
      referenceActorId,
      reason: 'Reference peer not loaded'
    }
  }

  const rttMs = input.peerRttsMs[referenceActorId] ?? 0
  const oneWaySec = Math.max(0, rttMs) / 2000
  const estimatedRefTime =
    refReport.status === 'playing' ? refReport.timeSec + oneWaySec : refReport.timeSec
  const driftSec = input.localTimeSec - estimatedRefTime

  if (nowMs - input.lastCorrectionAtMs < DRIFT_CORRECTION_COOLDOWN_MS) {
    return {
      action: 'none',
      targetTimeSec: Math.round(estimatedRefTime),
      driftSec,
      referenceActorId,
      reason: 'Cooldown active'
    }
  }

  if (refReport.status !== input.localStatus) {
    return {
      action: refReport.status === 'playing' ? 'play' : 'pause',
      targetTimeSec: Math.round(estimatedRefTime),
      driftSec,
      referenceActorId,
      reason: `State mismatch (peer ${refReport.status}, local ${input.localStatus})`
    }
  }

  if (Math.abs(driftSec) > DRIFT_TOLERANCE_SEC) {
    return {
      action: 'seek',
      targetTimeSec: Math.max(0, Math.round(estimatedRefTime)),
      driftSec,
      referenceActorId,
      reason: `Drift ${driftSec.toFixed(1)}s exceeded ±${DRIFT_TOLERANCE_SEC}s threshold`
    }
  }

  return {
    action: 'none',
    targetTimeSec: Math.round(estimatedRefTime),
    driftSec,
    referenceActorId,
    reason: 'Within drift tolerance'
  }
}
