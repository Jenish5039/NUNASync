import type { SessionNetworkState } from '../services/webrtcManager'
import type { SyncCoordinatorState } from '../services/playbackSyncCoordinator'
import { CloseIcon } from './Icons'

interface NetworkSettingsModalProps {
  open: boolean
  onClose: () => void
  signalingUrl: string
  onSignalingUrlChange: (value: string) => void
  turnUrl: string
  onTurnUrlChange: (value: string) => void
  turnUsername: string
  onTurnUsernameChange: (value: string) => void
  turnCredential: string
  onTurnCredentialChange: (value: string) => void
  forceRelay: boolean
  onForceRelayChange: (value: boolean) => void
  network: SessionNetworkState
  syncState: SyncCoordinatorState
}

export function NetworkSettingsModal({
  open,
  onClose,
  signalingUrl,
  onSignalingUrlChange,
  turnUrl,
  onTurnUrlChange,
  turnUsername,
  onTurnUsernameChange,
  turnCredential,
  onTurnCredentialChange,
  forceRelay,
  onForceRelayChange,
  network,
  syncState
}: NetworkSettingsModalProps) {
  if (!open) {
    return null
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="card-header">
          <h2 className="card-title">Network &amp; Diagnostics</h2>
          <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="Close">
            <CloseIcon />
          </button>
        </div>

        <label className="field">
          Signaling Server URL
          <input
            type="text"
            className="input input-mono"
            value={signalingUrl}
            onChange={(e) => onSignalingUrlChange(e.target.value)}
          />
        </label>

        <label className="field">
          Optional TURN Relay URL (for strict firewalls)
          <input
            type="text"
            className="input input-mono"
            value={turnUrl}
            onChange={(e) => onTurnUrlChange(e.target.value)}
            placeholder="turn:turn.example.com:3478 (optional)"
          />
        </label>

        <div className="join-row">
          <label className="field" style={{ flex: 1 }}>
            TURN Username
            <input
              type="text"
              className="input"
              value={turnUsername}
              onChange={(e) => onTurnUsernameChange(e.target.value)}
            />
          </label>
          <label className="field" style={{ flex: 1 }}>
            TURN Credential
            <input
              type="password"
              className="input"
              value={turnCredential}
              onChange={(e) => onTurnCredentialChange(e.target.value)}
            />
          </label>
        </div>

        <label className="toggle-label" style={{ fontSize: '12px' }}>
          <input
            type="checkbox"
            checked={forceRelay}
            onChange={(e) => onForceRelayChange(e.target.checked)}
          />
          Force TURN relay only (advanced network testing)
        </label>

        <div className="diag-box">
          <div>Session phase: {network.phase}</div>
          <div>Local participant: {network.localParticipantId ?? 'none'}</div>
          <div>Lamport clock: {syncState.lamportClock} | Drift: {syncState.lastDriftSec}s</div>
          {network.peers.map((peer) => (
            <div key={peer.participantId}>
              {peer.participantId}: PC={peer.connectionState}, DC={peer.dataChannelState}, ICE=[
              {peer.discoveredCandidateTypes.join(', ') || 'none'}]
              {peer.activeRoute ? ` (${peer.activeRoute})` : ''}
              {peer.rttMs !== null ? ` · ${peer.rttMs}ms` : ''}
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  )
}
