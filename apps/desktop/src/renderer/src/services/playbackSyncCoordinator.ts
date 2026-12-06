import {
  P2P_PROTOCOL_VERSION,
  type MediaInfoMessage,
  type P2PMessage,
  type PlaybackCommandMessage,
  type PlaybackStateReportMessage,
  type SyncAction,
  type SyncSnapshotMessage
} from '../../../../../../shared/protocol/p2p'
import type { PlaybackStateSnapshot, SelectedMovieFile } from '../../../shared/ipc'
import {
  EchoGuard,
  SyncEngine,
  compareMediaCompatibility,
  evaluateDriftCorrection,
  type LocalMediaSummary,
  type MediaCompatibilityReport
} from './syncEngine'
import { webrtcSessionManager, type SessionNetworkState } from './webrtcManager'

export interface SyncCoordinatorState {
  mediaCompatibility: MediaCompatibilityReport
  remoteMediaByPeer: Record<string, MediaInfoMessage>
  autoDriftEnabled: boolean
  lastDriftSec: number
  lastSyncNote: string | null
  lamportClock: number
}

type SyncListener = (state: SyncCoordinatorState) => void

const HEARTBEAT_INTERVAL_MS = 2_000

/**
 * Coordinates synchronized Play/Pause/Seek, media verification, echo suppression,
 * and automatic drift correction between WebRTC peers and the local VLC agent.
 */
class PlaybackSyncCoordinator {
  private syncEngine = new SyncEngine()
  private echoGuard = new EchoGuard()
  private started = false
  private listeners = new Set<SyncListener>()

  private localMovie: SelectedMovieFile | null = null
  private localDurationSec: number | null = null
  private latestPlayback: PlaybackStateSnapshot | null = null
  private networkState: SessionNetworkState = webrtcSessionManager.getState()

  private remoteMedia = new Map<string, MediaInfoMessage>()
  private remoteStates = new Map<string, PlaybackStateReportMessage>()
  private lastCorrectionAtMs = 0
  private heartbeatTimer: number | null = null

  private uiState: SyncCoordinatorState = {
    mediaCompatibility: compareMediaCompatibility(null, []),
    remoteMediaByPeer: {},
    autoDriftEnabled: true,
    lastDriftSec: 0,
    lastSyncNote: null,
    lamportClock: 0
  }

  start(): void {
    if (this.started) {
      return
    }
    this.started = true

    webrtcSessionManager.subscribe((net) => {
      const previousPhase = this.networkState.phase
      this.networkState = net

      const activeIds = new Set(net.peers.map((p) => p.participantId))
      for (const id of Array.from(this.remoteMedia.keys())) {
        if (!activeIds.has(id)) {
          this.remoteMedia.delete(id)
        }
      }
      for (const id of Array.from(this.remoteStates.keys())) {
        if (!activeIds.has(id)) {
          this.remoteStates.delete(id)
        }
      }

      if (net.phase === 'idle' && previousPhase !== 'idle') {
        this.syncEngine.reset()
        this.remoteMedia.clear()
        this.remoteStates.clear()
        this.lastCorrectionAtMs = 0
        this.uiState = {
          ...this.uiState,
          lastDriftSec: 0,
          lastSyncNote: null
        }
      }

      this.recomputeState()
    })

    webrtcSessionManager.onPeerOpen((peerId) => {
      const mediaMsg = this.buildLocalMediaMessage()
      if (mediaMsg) {
        webrtcSessionManager.sendP2PMessage(peerId, mediaMsg)
      }

      const actorId = this.networkState.localParticipantId
      if (actorId && this.latestPlayback?.vlcRunning) {
        const snapshot = this.syncEngine.createSnapshot(
          actorId,
          this.latestPlayback.status,
          this.latestPlayback.timeSec
        )
        webrtcSessionManager.sendP2PMessage(peerId, snapshot)
      }
    })

    webrtcSessionManager.onP2PMessage((fromPeerId, message) => {
      void this.handleP2PMessage(fromPeerId, message)
    })

    if (window.nunaDesktop) {
      void window.nunaDesktop
        .getPlaybackState()
        .then((snap) => this.handlePlaybackSnapshot(snap))
        .catch(() => undefined)

      window.nunaDesktop.onPlaybackState((snap) => {
        this.handlePlaybackSnapshot(snap)
      })

      window.nunaDesktop.onLocalPlaybackEvent((localEvent) => {
        if (this.echoGuard.isSuppressed()) {
          return
        }
        const actorId = this.networkState.localParticipantId
        if (!actorId) {
          return
        }
        const cmd = this.syncEngine.createLocalCommand(
          actorId,
          localEvent.type,
          localEvent.timeSec
        )
        const sent = webrtcSessionManager.broadcastP2PMessage(cmd)
        if (sent > 0) {
          this.uiState.lastSyncNote = `Synced VLC ${cmd.action} @ ${cmd.targetTimeSec}s to ${sent} peer(s)`
        }
        this.recomputeState()
      })
    }

    this.heartbeatTimer = window.setInterval(() => {
      this.sendHeartbeat()
    }, HEARTBEAT_INTERVAL_MS)
  }

  stop(): void {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
    this.started = false
  }

  getState(): SyncCoordinatorState {
    return this.uiState
  }

  subscribe(listener: SyncListener): () => void {
    this.start()
    this.listeners.add(listener)
    listener(this.uiState)
    return () => {
      this.listeners.delete(listener)
    }
  }

  setAutoDriftEnabled(enabled: boolean): void {
    this.uiState = { ...this.uiState, autoDriftEnabled: enabled }
    this.emit()
  }

  setLocalMovie(file: SelectedMovieFile | null): void {
    this.localMovie = file
    this.localDurationSec = null
    const mediaMsg = this.buildLocalMediaMessage()
    if (mediaMsg) {
      webrtcSessionManager.broadcastP2PMessage(mediaMsg)
    }
    this.recomputeState()
  }

  async performLocalPlaybackAction(
    action: SyncAction,
    targetTimeSec: number
  ): Promise<PlaybackStateSnapshot | null> {
    const bridge = window.nunaDesktop
    if (!bridge) {
      return null
    }

    const actorId = this.networkState.localParticipantId
    if (actorId) {
      const cmd = this.syncEngine.createLocalCommand(actorId, action, targetTimeSec)
      const sent = webrtcSessionManager.broadcastP2PMessage(cmd)
      if (sent > 0) {
        this.uiState.lastSyncNote = `Sent ${action} @ ${cmd.targetTimeSec}s`
      }
      this.recomputeState()
    }

    if (action === 'play') {
      return bridge.playPlayback()
    }
    if (action === 'pause') {
      return bridge.pausePlayback()
    }
    return bridge.seekPlayback(targetTimeSec)
  }

  private handlePlaybackSnapshot(snapshot: PlaybackStateSnapshot): void {
    const previous = this.latestPlayback
    this.latestPlayback = snapshot

    if (
      previous?.vlcRunning &&
      previous.status === 'playing' &&
      !snapshot.vlcRunning &&
      !this.echoGuard.isSuppressed()
    ) {
      const actorId = this.networkState.localParticipantId
      if (actorId) {
        const cmd = this.syncEngine.createLocalCommand(actorId, 'pause', previous.timeSec)
        const sent = webrtcSessionManager.broadcastP2PMessage(cmd)
        if (sent > 0) {
          this.uiState.lastSyncNote = `VLC closed — paused ${sent} peer(s) @ ${previous.timeSec}s`
          this.recomputeState()
        }
      }
    }

    if (snapshot.vlcRunning && snapshot.lengthSec > 0 && this.localDurationSec !== snapshot.lengthSec) {
      this.localDurationSec = snapshot.lengthSec
      const mediaMsg = this.buildLocalMediaMessage()
      if (mediaMsg) {
        webrtcSessionManager.broadcastP2PMessage(mediaMsg)
      }
      this.recomputeState()
    }
  }

  private async handleP2PMessage(fromPeerId: string, msg: P2PMessage): Promise<void> {
    switch (msg.type) {
      case 'media_info':
        this.remoteMedia.set(fromPeerId, msg)
        this.recomputeState()
        break

      case 'playback_command':
        await this.handleRemoteCommand(msg)
        break

      case 'sync_snapshot':
        await this.handleSyncSnapshot(msg)
        break

      case 'playback_state':
        this.remoteStates.set(fromPeerId, msg)
        await this.checkDriftCorrection()
        break
    }
  }

  private async handleRemoteCommand(cmd: PlaybackCommandMessage): Promise<void> {
    const decision = this.syncEngine.receiveRemoteCommand(cmd)
    if (!decision.apply) {
      if (decision.reason === 'superseded') {
        this.uiState.lastSyncNote = `Ignored superseded ${cmd.action} from ${cmd.actorId}`
        this.recomputeState()
      }
      return
    }

    await this.applyActionToVlc(cmd.action, cmd.targetTimeSec, `Synced ${cmd.action} from peer @ ${cmd.targetTimeSec}s`)
  }

  private async handleSyncSnapshot(snapshot: SyncSnapshotMessage): Promise<void> {
    const { apply } = this.syncEngine.receiveSnapshot(snapshot)
    if (!apply) {
      return
    }

    if (snapshot.status === 'playing' || snapshot.status === 'paused') {
      await this.applyActionToVlc(
        snapshot.status === 'playing' ? 'play' : 'pause',
        snapshot.timeSec,
        `Caught up to session (${snapshot.status} @ ${snapshot.timeSec}s)`
      )
    }
  }

  private async checkDriftCorrection(): Promise<void> {
    if (
      !this.uiState.autoDriftEnabled ||
      !this.latestPlayback?.vlcRunning ||
      !this.networkState.localParticipantId
    ) {
      return
    }

    const peerRttsMs: Record<string, number | null> = {}
    for (const peer of this.networkState.peers) {
      peerRttsMs[peer.participantId] = peer.rttMs
    }

    const decision = evaluateDriftCorrection({
      localActorId: this.networkState.localParticipantId,
      localStatus: this.latestPlayback.status,
      localTimeSec: this.latestPlayback.timeSec,
      lastOrder: this.syncEngine.getLastOrder(),
      remoteReports: Array.from(this.remoteStates.values()),
      peerRttsMs,
      lastCorrectionAtMs: this.lastCorrectionAtMs
    })

    this.uiState.lastDriftSec = Number(decision.driftSec.toFixed(1))

    if (decision.action !== 'none') {
      this.lastCorrectionAtMs = Date.now()
      await this.applyActionToVlc(
        decision.action,
        decision.targetTimeSec,
        `Auto-corrected (${decision.reason})`
      )
    } else {
      this.recomputeState()
    }
  }

  private async applyActionToVlc(
    action: SyncAction,
    targetTimeSec: number,
    note: string
  ): Promise<void> {
    const bridge = window.nunaDesktop
    if (!bridge) {
      return
    }

    if (!this.latestPlayback?.vlcRunning) {
      this.uiState.lastSyncNote = `${note} — open your movie in VLC to apply`
      this.recomputeState()
      return
    }

    this.echoGuard.markRemoteApplied()
    try {
      const currentTime = this.latestPlayback.timeSec
      if (action === 'play') {
        if (Math.abs(currentTime - targetTimeSec) > 1) {
          await bridge.seekPlayback(targetTimeSec)
        }
        await bridge.playPlayback()
      } else if (action === 'pause') {
        await bridge.pausePlayback()
        if (Math.abs(currentTime - targetTimeSec) > 1) {
          await bridge.seekPlayback(targetTimeSec)
        }
      } else if (action === 'seek') {
        await bridge.seekPlayback(targetTimeSec)
      }
      this.uiState.lastSyncNote = note
    } catch (error) {
      this.uiState.lastSyncNote =
        error instanceof Error ? error.message : 'Failed to apply remote sync action'
    }
    this.recomputeState()
  }

  private sendHeartbeat(): void {
    const actorId = this.networkState.localParticipantId
    if (!actorId || !this.latestPlayback?.vlcRunning) {
      return
    }

    const report: PlaybackStateReportMessage = {
      v: P2P_PROTOCOL_VERSION,
      type: 'playback_state',
      actorId,
      lamportClock: this.syncEngine.getLamportClock(),
      status: this.latestPlayback.status,
      timeSec: this.latestPlayback.timeSec,
      lengthSec: this.latestPlayback.lengthSec,
      sentAtMs: Date.now()
    }

    webrtcSessionManager.broadcastP2PMessage(report)
  }

  private buildLocalMediaMessage(): MediaInfoMessage | null {
    const actorId = this.networkState.localParticipantId
    if (!actorId || !this.localMovie) {
      return null
    }
    return {
      v: P2P_PROTOCOL_VERSION,
      type: 'media_info',
      actorId,
      fileName: this.localMovie.fileName,
      extension: this.localMovie.extension,
      sizeBytes: this.localMovie.sizeBytes,
      sampleHash: this.localMovie.sampleHash,
      durationSec: this.localDurationSec
    }
  }

  private getLocalMediaSummary(): LocalMediaSummary | null {
    if (!this.localMovie) {
      return null
    }
    return {
      fileName: this.localMovie.fileName,
      extension: this.localMovie.extension,
      sizeBytes: this.localMovie.sizeBytes,
      sampleHash: this.localMovie.sampleHash,
      durationSec: this.localDurationSec
    }
  }

  private recomputeState(): void {
    const remoteList = Array.from(this.remoteMedia.values())
    const remoteMediaByPeer: Record<string, MediaInfoMessage> = {}
    for (const [id, info] of this.remoteMedia.entries()) {
      remoteMediaByPeer[id] = info
    }

    this.uiState = {
      ...this.uiState,
      mediaCompatibility: compareMediaCompatibility(this.getLocalMediaSummary(), remoteList),
      remoteMediaByPeer,
      lamportClock: this.syncEngine.getLamportClock()
    }
    this.emit()
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.uiState)
    }
  }
}

export const playbackSyncCoordinator = new PlaybackSyncCoordinator()
