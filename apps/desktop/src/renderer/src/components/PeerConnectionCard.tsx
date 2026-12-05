import { useState } from 'react'
import {
  webrtcSessionManager,
  type SessionNetworkState
} from '../services/webrtcManager'
import type { TurnServerConfig } from '../services/webrtcHelpers'
import { CheckIcon, CopyIcon } from './Icons'

interface PeerConnectionCardProps {
  network: SessionNetworkState
  signalingUrl: string
  turnConfig?: TurnServerConfig
}

export function PeerConnectionCard({
  network,
  signalingUrl,
  turnConfig
}: PeerConnectionCardProps) {
  const [joinCode, setJoinCode] = useState('')
  const [copied, setCopied] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)

  async function handleHostSession(): Promise<void> {
    setLocalError(null)
    try {
      await webrtcSessionManager.hostSession(signalingUrl, turnConfig)
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : 'Unable to start watch party.')
    }
  }

  function handleJoinSession(): void {
    setLocalError(null)
    try {
      webrtcSessionManager.joinSession(signalingUrl, joinCode, turnConfig)
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : 'Unable to join watch party.')
    }
  }

  async function handleCopyCode(): Promise<void> {
    if (!network.sessionCode) {
      return
    }
    await navigator.clipboard.writeText(network.sessionCode)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1600)
  }

  const isActive = network.phase !== 'idle'
  const isConnected = network.peers.some((p) => p.dataChannelState === 'open')
  const displayError = localError || network.error

  return (
    <section className="card">
      <div className="card-header">
        <div className="step-label">
          <span className={`step-num ${isConnected ? 'done' : ''}`}>1</span>
          <h2 className="card-title">Connect</h2>
        </div>

        {isActive && (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => webrtcSessionManager.disconnect()}
          >
            Leave
          </button>
        )}
      </div>

      {displayError && <div className="alert-error">{displayError}</div>}

      {!isActive ? (
        <div className="connect-body">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void handleHostSession()}
          >
            Start Watch Party
          </button>

          <div className="divider-or">or join with a code</div>

          <form
            className="join-row"
            onSubmit={(e) => {
              e.preventDefault()
              if (joinCode.trim()) {
                handleJoinSession()
              }
            }}
          >
            <input
              type="text"
              className="input input-mono"
              placeholder="K7M9-P3TX"
              value={joinCode}
              onChange={(e) => setJoinCode(e.target.value)}
            />
            <button
              type="submit"
              className="btn btn-secondary"
              disabled={!joinCode.trim()}
            >
              Join
            </button>
          </form>

          <p className="muted-hint">
            Start a party to get an 8-character code, or enter a friend&apos;s code to pair directly.
          </p>
        </div>
      ) : (
        <div className="connect-body">
          {network.sessionCode && (
            <div className="code-banner">
              <div>
                <div className="code-caption">
                  {network.role === 'host' ? 'Share this code with a friend' : 'Watch party code'}
                </div>
                <div className="code-value">{network.sessionCode}</div>
              </div>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void handleCopyCode()}
              >
                {copied ? (
                  <>
                    <CheckIcon />
                    Copied
                  </>
                ) : (
                  <>
                    <CopyIcon />
                    Copy
                  </>
                )}
              </button>
            </div>
          )}

          {network.peers.length === 0 ? (
            <p className="muted-hint">
              Waiting for your friend to enter code <strong>{network.sessionCode ?? '...'}</strong>...
            </p>
          ) : (
            <div className="peer-list">
              {network.peers.map((peer, idx) => {
                const open = peer.dataChannelState === 'open'
                return (
                  <div key={peer.participantId} className="peer-row">
                    <span style={{ fontWeight: 600 }}>Friend #{idx + 1}</span>
                    <span className={`pill ${open ? 'pill-success' : 'pill-warn'}`}>
                      <span className="dot" />
                      {open
                        ? peer.rttMs !== null
                          ? `Connected · ${peer.rttMs} ms`
                          : 'Connected'
                        : 'Connecting...'}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
