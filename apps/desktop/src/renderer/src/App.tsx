import { useEffect, useRef, useState } from 'react'
import type { PlaybackStateSnapshot, SelectedMovieFile } from '../../shared/ipc'
import { CheckIcon, CopyIcon, SettingsIcon, SyncBrandIcon } from './components/Icons'
import { MovieSelectorCard } from './components/MovieSelectorCard'
import { NetworkSettingsModal } from './components/NetworkSettingsModal'
import { PeerConnectionCard } from './components/PeerConnectionCard'
import { PlaybackControlsCard } from './components/PlaybackControlsCard'
import {
  playbackSyncCoordinator,
  type SyncCoordinatorState
} from './services/playbackSyncCoordinator'
import type { TurnServerConfig } from './services/webrtcHelpers'
import { webrtcSessionManager, type SessionNetworkState } from './services/webrtcManager'

const DEFAULT_SIGNALING_URL =
  import.meta.env.VITE_NUNASYNC_SIGNALING_URL || 'http://127.0.0.1:8787'

export default function App() {
  const [selectedMovie, setSelectedMovie] = useState<SelectedMovieFile | null>(null)
  const [playback, setPlayback] = useState<PlaybackStateSnapshot | null>(null)
  const [cinemaRequested, setCinemaRequested] = useState(false)
  const wasVlcRunningRef = useRef(false)
  const [network, setNetwork] = useState<SessionNetworkState>(() =>
    webrtcSessionManager.getState()
  )
  const [syncState, setSyncState] = useState<SyncCoordinatorState>(() =>
    playbackSyncCoordinator.getState()
  )
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [copiedCode, setCopiedCode] = useState(false)
  const [signalingUrl, setSignalingUrl] = useState(DEFAULT_SIGNALING_URL)
  const [turnUrl, setTurnUrl] = useState('')
  const [turnUsername, setTurnUsername] = useState('')
  const [turnCredential, setTurnCredential] = useState('')
  const [forceRelay, setForceRelay] = useState(false)

  useEffect(() => {
    const unsubNet = webrtcSessionManager.subscribe(setNetwork)
    const unsubSync = playbackSyncCoordinator.subscribe(setSyncState)

    let unsubPlayback: (() => void) | undefined
    if (window.nunaDesktop) {
      void window.nunaDesktop
        .getPlaybackState()
        .then((snap) => {
          setPlayback(snap)
          if (snap.vlcRunning) {
            wasVlcRunningRef.current = true
            setCinemaRequested(true)
          }
        })
        .catch(() => undefined)

      unsubPlayback = window.nunaDesktop.onPlaybackState((snap) => {
        setPlayback(snap)
        if (snap.vlcRunning) {
          wasVlcRunningRef.current = true
          setCinemaRequested(true)
        } else if (wasVlcRunningRef.current) {
          wasVlcRunningRef.current = false
          setCinemaRequested(false)
        }
      })
    }

    return () => {
      unsubNet()
      unsubSync()
      unsubPlayback?.()
    }
  }, [])

  // Escape exits Settings modal cleanly.
  useEffect(() => {
    if (!settingsOpen) {
      return
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSettingsOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [settingsOpen])

  function getTurnConfig(): TurnServerConfig | undefined {
    if (!turnUrl.trim()) {
      return forceRelay ? { urls: '', forceRelay: true } : undefined
    }
    return {
      urls: turnUrl,
      username: turnUsername,
      credential: turnCredential,
      forceRelay
    }
  }

  function handleMovieSelected(file: SelectedMovieFile): void {
    setSelectedMovie(file)
    playbackSyncCoordinator.setLocalMovie(file)
  }

  async function handleCopySessionCode(): Promise<void> {
    if (!network.sessionCode) {
      return
    }
    await navigator.clipboard.writeText(network.sessionCode)
    setCopiedCode(true)
    window.setTimeout(() => setCopiedCode(false), 1500)
  }

  const connectedPeer = network.peers.find((p) => p.dataChannelState === 'open')
  const isPeerConnected = Boolean(connectedPeer)
  const isMediaMatched = syncState.mediaCompatibility.status === 'match'
  const cinemaMode = cinemaRequested || Boolean(playback?.vlcRunning)

  function renderPresencePill() {
    if (connectedPeer) {
      const rttLabel = connectedPeer.rttMs !== null ? ` · ${connectedPeer.rttMs}ms` : ''
      return (
        <span className="pill pill-success">
          <span className="dot" />
          Watching together{rttLabel}
        </span>
      )
    }
    if (network.phase === 'waiting') {
      return (
        <span className="pill pill-info">
          <span className="dot" />
          Waiting for friend
        </span>
      )
    }
    if (network.phase === 'connecting' || network.phase === 'reconnecting') {
      return (
        <span className="pill pill-warn">
          <span className="dot" />
          Connecting...
        </span>
      )
    }
    return <span className="pill">Solo mode</span>
  }

  return (
    <div className={`app-shell ${cinemaMode ? 'cinema-shell' : ''}`}>
      {!cinemaMode ? (
        <>
          <header className="topbar">
            <div className="brand">
              <div className="brand-mark">
                <SyncBrandIcon />
              </div>
              <div>
                <h1 className="brand-title">NUNASync</h1>
                <p className="brand-subtitle">Watch local movies together in sync</p>
              </div>
            </div>

            <div className="topbar-actions">
              {renderPresencePill()}
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => setSettingsOpen(true)}
                aria-label="Network settings"
              >
                <SettingsIcon />
                Settings
              </button>
            </div>
          </header>

          <div className="setup-grid">
            <PeerConnectionCard
              network={network}
              signalingUrl={signalingUrl}
              turnConfig={getTurnConfig()}
            />
            <MovieSelectorCard
              selectedFile={selectedMovie}
              onMovieSelected={handleMovieSelected}
              compatibility={syncState.mediaCompatibility}
            />
          </div>
        </>
      ) : (
        <header className="session-strip">
          <div className="session-strip-left">
            <div className="brand-mark" style={{ width: '28px', height: '28px', borderRadius: '8px' }}>
              <SyncBrandIcon />
            </div>
            <span className="session-movie-title">
              {selectedMovie?.fileName ??
                playback?.loadedFilePath?.split(/[/\\]/).pop() ??
                'Local Movie'}
            </span>
            {isMediaMatched && <span className="pill pill-success">Exact match</span>}
            {syncState.mediaCompatibility.status === 'different_file' && (
              <span className="pill pill-warn">Different file</span>
            )}
            {network.sessionCode && (
              <button
                type="button"
                className="btn btn-secondary btn-sm input-mono"
                onClick={() => void handleCopySessionCode()}
                title="Copy pairing code"
              >
                {copiedCode ? <CheckIcon /> : <CopyIcon />}
                {network.sessionCode}
              </button>
            )}
          </div>

          <div className="topbar-actions">
            {renderPresencePill()}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setSettingsOpen(true)}
            >
              <SettingsIcon />
              Settings
            </button>
          </div>
        </header>
      )}

      <PlaybackControlsCard
        hasSelectedMovie={Boolean(selectedMovie)}
        isPeerConnected={isPeerConnected}
        isMediaMatched={isMediaMatched}
        cinemaMode={cinemaMode}
        overlayHidden={settingsOpen}
        playback={playback}
        syncState={syncState}
        onPlaybackChange={setPlayback}
        onRequestCinemaMode={setCinemaRequested}
      />

      <NetworkSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        signalingUrl={signalingUrl}
        onSignalingUrlChange={setSignalingUrl}
        turnUrl={turnUrl}
        onTurnUrlChange={setTurnUrl}
        turnUsername={turnUsername}
        onTurnUsernameChange={setTurnUsername}
        turnCredential={turnCredential}
        onTurnCredentialChange={setTurnCredential}
        forceRelay={forceRelay}
        onForceRelayChange={setForceRelay}
        network={network}
        syncState={syncState}
      />
    </div>
  )
}
