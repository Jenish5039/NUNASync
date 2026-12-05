import {
  P2P_DATA_CHANNEL_LABEL,
  P2P_PROTOCOL_VERSION,
  parseP2PMessage,
  type P2PMessage
} from '../../../../../../shared/protocol/p2p'
import {
  SIGNALING_PROTOCOL_VERSION,
  type IceCandidatePayload,
  type SdpPayload,
  type ServerToClientSignalingMessage
} from '../../../../../../shared/protocol/signaling'
import { createSignalingSession, SignalingClient } from './signalingClient'
import {
  buildIceServersConfig,
  extractIceCandidateType,
  isPolitePeer,
  type IceCandidateKind,
  type TurnServerConfig
} from './webrtcHelpers'

export interface PeerSnapshot {
  participantId: string
  connectionState: RTCPeerConnectionState
  iceConnectionState: RTCIceConnectionState
  dataChannelState: RTCDataChannelState | 'none'
  discoveredCandidateTypes: IceCandidateKind[]
  activeRoute: string | null
  rttMs: number | null
}

export interface SessionNetworkState {
  phase: 'idle' | 'connecting' | 'waiting' | 'connected' | 'reconnecting' | 'error'
  role: 'host' | 'joiner' | null
  sessionCode: string | null
  expiresAt: string | null
  localParticipantId: string | null
  peers: PeerSnapshot[]
  error: string | null
}

interface ManagedPeer {
  participantId: string
  pc: RTCPeerConnection
  dc: RTCDataChannel | null
  makingOffer: boolean
  pendingCandidates: RTCIceCandidateInit[]
  discoveredTypes: Set<IceCandidateKind>
  activeRoute: string | null
  rttMs: number | null
}

type StateListener = (state: SessionNetworkState) => void
type P2PMessageListener = (fromPeerId: string, message: P2PMessage) => void
type PeerOpenListener = (peerId: string) => void

/**
 * Coordinates signaling + RTCPeerConnection + RTCDataChannel lifecycle inside the Renderer,
 * including ICE restart recovery, signaling reconnection, and periodic RTT pings.
 */
export class WebRtcSessionManager {
  private signaling = new SignalingClient()
  private peers = new Map<string, ManagedPeer>()
  private listeners = new Set<StateListener>()
  private messageListeners = new Set<P2PMessageListener>()
  private peerOpenListeners = new Set<PeerOpenListener>()
  private turnConfig: TurnServerConfig | undefined
  private activeSignalingUrl: string | null = null
  private manualDisconnect = false
  private reconnectAttempts = 0
  private reconnectTimer: number | null = null
  private rttTimer: number | null = null

  private state: SessionNetworkState = {
    phase: 'idle',
    role: null,
    sessionCode: null,
    expiresAt: null,
    localParticipantId: null,
    peers: [],
    error: null
  }

  getState(): SessionNetworkState {
    return this.state
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener)
    listener(this.state)
    return () => {
      this.listeners.delete(listener)
    }
  }

  onP2PMessage(listener: P2PMessageListener): () => void {
    this.messageListeners.add(listener)
    return () => {
      this.messageListeners.delete(listener)
    }
  }

  onPeerOpen(listener: PeerOpenListener): () => void {
    this.peerOpenListeners.add(listener)
    return () => {
      this.peerOpenListeners.delete(listener)
    }
  }

  async hostSession(signalingUrl: string, turnConfig?: TurnServerConfig): Promise<void> {
    this.disconnect()
    this.manualDisconnect = false
    this.activeSignalingUrl = signalingUrl
    this.turnConfig = turnConfig

    this.setState({
      phase: 'connecting',
      role: 'host',
      sessionCode: null,
      expiresAt: null,
      localParticipantId: null,
      peers: [],
      error: null
    })

    const session = await createSignalingSession(signalingUrl)
    this.setState({
      ...this.state,
      sessionCode: session.code,
      expiresAt: session.expiresAt
    })

    this.connectSignaling(signalingUrl, session.code)
  }

  joinSession(signalingUrl: string, code: string, turnConfig?: TurnServerConfig): void {
    this.disconnect()
    this.manualDisconnect = false
    this.activeSignalingUrl = signalingUrl
    this.turnConfig = turnConfig

    this.setState({
      phase: 'connecting',
      role: 'joiner',
      sessionCode: code.trim().toUpperCase(),
      expiresAt: null,
      localParticipantId: null,
      peers: [],
      error: null
    })

    this.connectSignaling(signalingUrl, code)
  }

  sendP2PMessage(participantId: string, message: P2PMessage): boolean {
    const peer = this.peers.get(participantId)
    if (!peer || !peer.dc || peer.dc.readyState !== 'open') {
      return false
    }
    peer.dc.send(JSON.stringify(message))
    return true
  }

  broadcastP2PMessage(message: P2PMessage): number {
    const encoded = JSON.stringify(message)
    let sent = 0
    for (const peer of this.peers.values()) {
      if (peer.dc && peer.dc.readyState === 'open') {
        peer.dc.send(encoded)
        sent += 1
      }
    }
    return sent
  }

  pingPeer(participantId: string): void {
    const pingMsg: P2PMessage = {
      v: P2P_PROTOCOL_VERSION,
      type: 'ping',
      id: crypto.randomUUID(),
      sentAtMs: performance.now()
    }
    this.sendP2PMessage(participantId, pingMsg)
  }

  disconnect(): void {
    this.manualDisconnect = true
    this.clearReconnectTimer()
    this.clearRttTimer()
    this.reconnectAttempts = 0
    this.activeSignalingUrl = null
    this.signaling.close()

    for (const peer of this.peers.values()) {
      peer.dc?.close()
      peer.pc.close()
    }
    this.peers.clear()

    this.setState({
      phase: 'idle',
      role: null,
      sessionCode: null,
      expiresAt: null,
      localParticipantId: null,
      peers: [],
      error: null
    })
  }

  private connectSignaling(signalingUrl: string, code: string): void {
    this.signaling.connect(signalingUrl, code, {
      onMessage: (message) => void this.handleSignalingMessage(message),
      onClose: (reason) => {
        if (this.manualDisconnect || this.state.phase === 'idle') {
          return
        }
        const hasOpenChannel = Array.from(this.peers.values()).some(
          (p) => p.dc?.readyState === 'open'
        )
        if (!hasOpenChannel) {
          this.scheduleSignalingReconnect(reason)
        }
      },
      onError: (message) => {
        if (this.manualDisconnect) {
          return
        }
        this.setState({
          ...this.state,
          error: message
        })
      }
    })
  }

  private scheduleSignalingReconnect(reason: string): void {
    if (
      this.manualDisconnect ||
      !this.activeSignalingUrl ||
      !this.state.sessionCode ||
      this.reconnectAttempts >= 5
    ) {
      this.setState({
        ...this.state,
        phase: 'error',
        error: `Signaling disconnected: ${reason}`
      })
      return
    }

    this.reconnectAttempts += 1
    const delayMs = Math.min(10_000, 1_000 * 2 ** (this.reconnectAttempts - 1))
    this.setState({
      ...this.state,
      phase: 'reconnecting',
      error: `Reconnecting to signaling (${this.reconnectAttempts}/5)...`
    })

    this.clearReconnectTimer()
    const url = this.activeSignalingUrl
    const code = this.state.sessionCode
    this.reconnectTimer = window.setTimeout(() => {
      if (!this.manualDisconnect && url && code) {
        this.connectSignaling(url, code)
      }
    }, delayMs)
  }

  private async handleSignalingMessage(msg: ServerToClientSignalingMessage): Promise<void> {
    switch (msg.type) {
      case 'welcome': {
        this.reconnectAttempts = 0
        this.clearReconnectTimer()
        this.setState({
          ...this.state,
          phase: msg.peers.length > 0 ? 'connecting' : 'waiting',
          sessionCode: msg.code,
          expiresAt: msg.expiresAt,
          localParticipantId: msg.participantId,
          error: null
        })

        for (const remoteId of msg.peers) {
          await this.initiatePeerConnection(remoteId)
        }
        break
      }

      case 'peer_joined': {
        this.getOrCreatePeer(msg.participantId)
        this.publishPeers()
        break
      }

      case 'peer_left': {
        const peer = this.peers.get(msg.participantId)
        if (peer) {
          peer.dc?.close()
          peer.pc.close()
          this.peers.delete(msg.participantId)
          this.publishPeers()
        }
        break
      }

      case 'sdp_offer':
        await this.handleRemoteOffer(msg.from, msg.payload)
        break

      case 'sdp_answer':
        await this.handleRemoteAnswer(msg.from, msg.payload)
        break

      case 'ice_candidate':
        await this.handleRemoteIceCandidate(msg.from, msg.payload)
        break

      case 'error':
        this.setState({
          ...this.state,
          phase: 'error',
          error: `${msg.code}: ${msg.message}`
        })
        break

      case 'pong':
        break
    }
  }

  private getOrCreatePeer(remoteId: string): ManagedPeer {
    const existing = this.peers.get(remoteId)
    if (existing) {
      return existing
    }

    const pc = new RTCPeerConnection({
      iceServers: buildIceServersConfig(this.turnConfig),
      iceTransportPolicy: this.turnConfig?.forceRelay ? 'relay' : 'all'
    })

    const peer: ManagedPeer = {
      participantId: remoteId,
      pc,
      dc: null,
      makingOffer: false,
      pendingCandidates: [],
      discoveredTypes: new Set<IceCandidateKind>(),
      activeRoute: null,
      rttMs: null
    }
    this.peers.set(remoteId, peer)

    pc.onicecandidate = (event) => {
      if (!event.candidate) {
        return
      }
      const kind = extractIceCandidateType(event.candidate.candidate)
      peer.discoveredTypes.add(kind)
      this.publishPeers()

      this.signaling.send({
        v: SIGNALING_PROTOCOL_VERSION,
        type: 'ice_candidate',
        to: remoteId,
        payload: {
          candidate: event.candidate.candidate,
          sdpMid: event.candidate.sdpMid,
          sdpMLineIndex: event.candidate.sdpMLineIndex,
          usernameFragment: event.candidate.usernameFragment
        }
      })
    }

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        void this.refreshSelectedRoute(peer)
      }
      this.publishPeers()
    }

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed' || pc.iceConnectionState === 'disconnected') {
        void this.attemptIceRestart(peer)
      }
      this.publishPeers()
    }

    pc.ondatachannel = (event) => {
      if (event.channel.label === P2P_DATA_CHANNEL_LABEL) {
        this.attachDataChannel(peer, event.channel)
      }
    }

    return peer
  }

  private async attemptIceRestart(peer: ManagedPeer): Promise<void> {
    if (this.manualDisconnect || peer.makingOffer || peer.pc.signalingState !== 'stable') {
      return
    }
    const localId = this.state.localParticipantId ?? ''
    if (!isPolitePeer(localId, peer.participantId)) {
      return
    }

    try {
      peer.makingOffer = true
      const offer = await peer.pc.createOffer({ iceRestart: true })
      await peer.pc.setLocalDescription(offer)
      if (peer.pc.localDescription) {
        this.signaling.send({
          v: SIGNALING_PROTOCOL_VERSION,
          type: 'sdp_offer',
          to: peer.participantId,
          payload: {
            type: 'offer',
            sdp: peer.pc.localDescription.sdp
          }
        })
      }
    } catch {
      // Signaling might be closed; connection state UI informs user.
    } finally {
      peer.makingOffer = false
    }
  }

  private async initiatePeerConnection(remoteId: string): Promise<void> {
    const peer = this.getOrCreatePeer(remoteId)
    const channel = peer.pc.createDataChannel(P2P_DATA_CHANNEL_LABEL, { ordered: true })
    this.attachDataChannel(peer, channel)

    try {
      peer.makingOffer = true
      const offer = await peer.pc.createOffer()
      await peer.pc.setLocalDescription(offer)
      if (peer.pc.localDescription) {
        this.signaling.send({
          v: SIGNALING_PROTOCOL_VERSION,
          type: 'sdp_offer',
          to: remoteId,
          payload: {
            type: 'offer',
            sdp: peer.pc.localDescription.sdp
          }
        })
      }
    } finally {
      peer.makingOffer = false
    }
  }

  private async handleRemoteOffer(remoteId: string, payload: SdpPayload): Promise<void> {
    const peer = this.getOrCreatePeer(remoteId)
    const localId = this.state.localParticipantId ?? ''
    const polite = isPolitePeer(localId, remoteId)

    const offerCollision = peer.makingOffer || peer.pc.signalingState !== 'stable'

    if (offerCollision && !polite) {
      return
    }

    if (offerCollision && polite) {
      await peer.pc.setLocalDescription({ type: 'rollback' })
    }

    await peer.pc.setRemoteDescription(payload)
    await this.flushPendingCandidates(peer)

    const answer = await peer.pc.createAnswer()
    await peer.pc.setLocalDescription(answer)
    if (peer.pc.localDescription) {
      this.signaling.send({
        v: SIGNALING_PROTOCOL_VERSION,
        type: 'sdp_answer',
        to: remoteId,
        payload: {
          type: 'answer',
          sdp: peer.pc.localDescription.sdp
        }
      })
    }
  }

  private async handleRemoteAnswer(remoteId: string, payload: SdpPayload): Promise<void> {
    const peer = this.peers.get(remoteId)
    if (!peer) {
      return
    }

    await peer.pc.setRemoteDescription(payload)
    await this.flushPendingCandidates(peer)
  }

  private async handleRemoteIceCandidate(
    remoteId: string,
    candidate: IceCandidatePayload
  ): Promise<void> {
    const peer = this.getOrCreatePeer(remoteId)
    if (!peer.pc.remoteDescription) {
      peer.pendingCandidates.push(candidate)
      return
    }

    try {
      await peer.pc.addIceCandidate(candidate)
    } catch {
      // Ignore stale ICE candidates.
    }
  }

  private async flushPendingCandidates(peer: ManagedPeer): Promise<void> {
    const queued = peer.pendingCandidates.splice(0)
    for (const candidate of queued) {
      try {
        await peer.pc.addIceCandidate(candidate)
      } catch {
        // Ignore stale ICE candidates.
      }
    }
  }

  private attachDataChannel(peer: ManagedPeer, channel: RTCDataChannel): void {
    peer.dc = channel

    channel.onopen = () => {
      this.ensureRttTimer()
      this.publishPeers()
      this.pingPeer(peer.participantId)
      for (const listener of this.peerOpenListeners) {
        listener(peer.participantId)
      }
    }

    channel.onclose = () => {
      this.publishPeers()
    }

    channel.onmessage = (event) => {
      if (typeof event.data !== 'string') {
        return
      }
      const msg = parseP2PMessage(event.data)
      if (!msg) {
        return
      }

      if (msg.type === 'ping') {
        const pong: P2PMessage = {
          v: P2P_PROTOCOL_VERSION,
          type: 'pong',
          id: msg.id,
          echoSentAtMs: msg.sentAtMs,
          respondedAtMs: Date.now()
        }
        if (channel.readyState === 'open') {
          channel.send(JSON.stringify(pong))
        }
        return
      }

      if (msg.type === 'pong') {
        peer.rttMs = Math.max(1, Math.round(performance.now() - msg.echoSentAtMs))
        this.publishPeers()
        return
      }

      for (const listener of this.messageListeners) {
        listener(peer.participantId, msg)
      }
    }

    this.publishPeers()
  }

  private ensureRttTimer(): void {
    if (this.rttTimer !== null) {
      return
    }
    this.rttTimer = window.setInterval(() => {
      for (const peer of this.peers.values()) {
        if (peer.dc?.readyState === 'open') {
          this.pingPeer(peer.participantId)
        }
      }
    }, 5_000)
  }

  private clearRttTimer(): void {
    if (this.rttTimer !== null) {
      window.clearInterval(this.rttTimer)
      this.rttTimer = null
    }
  }

  private clearReconnectTimer(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
  }

  private async refreshSelectedRoute(peer: ManagedPeer): Promise<void> {
    try {
      const stats = await peer.pc.getStats()
      const candidates = new Map<string, { candidateType?: string }>()
      let selectedPair: { localCandidateId?: string; remoteCandidateId?: string } | null = null

      stats.forEach((report) => {
        if (report.type === 'local-candidate' || report.type === 'remote-candidate') {
          candidates.set(report.id, report as { candidateType?: string })
        } else if (
          report.type === 'candidate-pair' &&
          (report as { state?: string; nominated?: boolean }).nominated &&
          (report as { state?: string }).state === 'succeeded'
        ) {
          selectedPair = report as { localCandidateId?: string; remoteCandidateId?: string }
        }
      })

      if (selectedPair) {
        const pair = selectedPair as { localCandidateId?: string; remoteCandidateId?: string }
        const localType = candidates.get(pair.localCandidateId ?? '')?.candidateType ?? '?'
        const remoteType = candidates.get(pair.remoteCandidateId ?? '')?.candidateType ?? '?'
        peer.activeRoute = `${localType} -> ${remoteType}`
        this.publishPeers()
      }
    } catch {
      // Stats inspection is diagnostic only.
    }
  }

  private publishPeers(): void {
    const snapshots: PeerSnapshot[] = Array.from(this.peers.values()).map((peer) => ({
      participantId: peer.participantId,
      connectionState: peer.pc.connectionState,
      iceConnectionState: peer.pc.iceConnectionState,
      dataChannelState: peer.dc?.readyState ?? 'none',
      discoveredCandidateTypes: Array.from(peer.discoveredTypes),
      activeRoute: peer.activeRoute,
      rttMs: peer.rttMs
    }))

    const anyOpen = snapshots.some((p) => p.dataChannelState === 'open')
    if (!anyOpen && this.peers.size === 0) {
      this.clearRttTimer()
    }

    const nextPhase = anyOpen
      ? 'connected'
      : this.state.localParticipantId
        ? snapshots.length > 0
          ? 'connecting'
          : 'waiting'
        : this.state.phase

    this.setState({
      ...this.state,
      phase: this.state.error && this.state.phase === 'error' ? 'error' : nextPhase,
      peers: snapshots
    })
  }

  private setState(next: SessionNetworkState): void {
    this.state = next
    for (const listener of this.listeners) {
      listener(next)
    }
  }
}

export const webrtcSessionManager = new WebRtcSessionManager()
