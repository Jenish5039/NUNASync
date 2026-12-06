import { useCallback, useEffect, useRef, useState } from 'react'
import type { PlaybackStateSnapshot, ViewportBounds } from '../../../shared/ipc'
import {
  playbackSyncCoordinator,
  type SyncCoordinatorState
} from '../services/playbackSyncCoordinator'
import {
  MaximizeIcon,
  PauseIcon,
  PlayIcon,
  VolumeMuteIcon,
  VolumeOnIcon
} from './Icons'

function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const seconds = safe % 60
  const mm = String(minutes).padStart(2, '0')
  const ss = String(seconds).padStart(2, '0')
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
}

interface PlaybackControlsCardProps {
  hasSelectedMovie: boolean
  isPeerConnected: boolean
  isMediaMatched: boolean
  cinemaMode: boolean
  overlayHidden: boolean
  playback: PlaybackStateSnapshot | null
  syncState: SyncCoordinatorState
  onPlaybackChange: (snapshot: PlaybackStateSnapshot) => void
  onRequestCinemaMode: (active: boolean) => void
}

export function PlaybackControlsCard({
  hasSelectedMovie,
  isPeerConnected,
  isMediaMatched,
  cinemaMode,
  overlayHidden,
  playback,
  syncState,
  onPlaybackChange,
  onRequestCinemaMode
}: PlaybackControlsCardProps) {
  const [busy, setBusy] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [dragSeconds, setDragSeconds] = useState<number | null>(null)
  const [hoverTime, setHoverTime] = useState<{ sec: number; pct: number } | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)

  const vlcRunning = Boolean(playback?.vlcRunning)
  const isEmbedded = Boolean(playback?.embedded)
  const isPlaying = vlcRunning && playback?.status === 'playing'
  const duration = playback?.lengthSec ?? 0
  const currentSeconds = dragSeconds ?? playback?.timeSec ?? 0
  const volume = playback?.volume ?? 100
  const muted = Boolean(playback?.muted)

  const measureViewport = useCallback((): ViewportBounds | undefined => {
    const el = stageRef.current
    if (!el) {
      return undefined
    }
    const rect = el.getBoundingClientRect()
    if (rect.width < 10 || rect.height < 10) {
      return undefined
    }
    return {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      visible: !overlayHidden
    }
  }, [overlayHidden])

  // Keep X11 video sub-window aligned with React's .video-stage and hidden when modals open.
  useEffect(() => {
    if (!vlcRunning || !isEmbedded || !window.nunaDesktop) {
      return
    }

    const syncBounds = () => {
      const bounds = measureViewport()
      if (bounds) {
        void window.nunaDesktop!.setPlaybackViewport(bounds)
      }
    }

    syncBounds()
    const observer = new ResizeObserver(syncBounds)
    if (stageRef.current) {
      observer.observe(stageRef.current)
    }
    window.addEventListener('resize', syncBounds)

    return () => {
      observer.disconnect()
      window.removeEventListener('resize', syncBounds)
    }
  }, [vlcRunning, isEmbedded, overlayHidden, cinemaMode, measureViewport])

  const runAction = useCallback(
    async (action: () => Promise<PlaybackStateSnapshot | null>): Promise<void> => {
      setBusy(true)
      setErrorMessage(null)
      try {
        const next = await action()
        if (next) {
          onPlaybackChange(next)
        }
      } catch (error) {
        setErrorMessage(error instanceof Error ? error.message : 'Playback command failed.')
      } finally {
        setBusy(false)
      }
    },
    [onPlaybackChange]
  )

  async function handleOpenPlayer(): Promise<void> {
    if (!window.nunaDesktop) {
      return
    }
    setBusy(true)
    setErrorMessage(null)
    onRequestCinemaMode(true)

    try {
      // Wait two animation frames so .video-stage mounts and receives its real layout rect.
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
      const viewport = measureViewport()
      const next = await window.nunaDesktop.launchSelectedMovie(viewport)
      onPlaybackChange(next)
    } catch (error) {
      onRequestCinemaMode(false)
      setErrorMessage(error instanceof Error ? error.message : 'Failed to open player.')
    } finally {
      setBusy(false)
    }
  }

  async function handleClosePlayer(): Promise<void> {
    if (!window.nunaDesktop) {
      return
    }
    await runAction(() => window.nunaDesktop!.stopPlayback())
    onRequestCinemaMode(false)
  }

  // Familiar keyboard shortcuts (Space, Left/Right, M, F) when watching.
  useEffect(() => {
    if (!vlcRunning) {
      return
    }

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return
      }

      if (event.code === 'Space') {
        event.preventDefault()
        void runAction(() =>
          playbackSyncCoordinator.performLocalPlaybackAction(
            isPlaying ? 'pause' : 'play',
            currentSeconds
          )
        )
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        void runAction(() =>
          playbackSyncCoordinator.performLocalPlaybackAction(
            'seek',
            Math.max(0, currentSeconds - 10)
          )
        )
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        void runAction(() =>
          playbackSyncCoordinator.performLocalPlaybackAction(
            'seek',
            duration > 0 ? Math.min(duration, currentSeconds + 10) : currentSeconds + 10
          )
        )
      } else if (event.key === 'm' || event.key === 'M') {
        event.preventDefault()
        if (window.nunaDesktop) {
          void runAction(() => window.nunaDesktop!.setMuted(!muted))
        }
      } else if (event.key === 'f' || event.key === 'F') {
        event.preventDefault()
        void window.nunaDesktop?.toggleFullscreen()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [vlcRunning, isPlaying, currentSeconds, duration, muted, runAction])

  if (!cinemaMode) {
    return (
      <section className="setup-launch-card">
        <div>
          <div className="step-label" style={{ marginBottom: '6px' }}>
            <span className={`step-num ${vlcRunning ? 'done' : ''}`}>3</span>
            <h2 className="card-title">Watch Together</h2>
          </div>
          <div className="readiness-row">
            <span className={`pill ${isPeerConnected ? 'pill-success' : ''}`}>
              <span className="dot" />
              {isPeerConnected ? 'Friend connected' : 'Solo preview (or connect a friend)'}
            </span>
            <span
              className={`pill ${
                isMediaMatched ? 'pill-success' : hasSelectedMovie ? 'pill-info' : ''
              }`}
            >
              {hasSelectedMovie
                ? isMediaMatched
                  ? 'Exact movie match'
                  : 'Movie ready'
                : 'No movie chosen'}
            </span>
          </div>
          {errorMessage && (
            <div className="alert-error" style={{ marginTop: '10px' }}>
              {errorMessage}
            </div>
          )}
        </div>

        <button
          type="button"
          className="btn btn-primary"
          disabled={!hasSelectedMovie || busy}
          onClick={() => void handleOpenPlayer()}
        >
          {busy ? 'Opening Player...' : 'Open VLC Player'}
        </button>
      </section>
    )
  }

  return (
    <div className="cinema-workspace">
      {errorMessage && <div className="alert-error">{errorMessage}</div>}

      <div ref={stageRef} className="video-stage">
        {!vlcRunning ? (
          <span>Loading embedded VLC player...</span>
        ) : !isEmbedded ? (
          <span>Playing in external VLC window (embedded X11 libvlc unavailable on this display)</span>
        ) : overlayHidden ? (
          <span>Video paused/hidden while Settings is open</span>
        ) : null}
      </div>

      <section className="player-dock">
        <div className="timeline-wrap">
          {hoverTime && duration > 0 && (
            <div className="hover-tooltip" style={{ left: `${hoverTime.pct}%` }}>
              {formatDuration(hoverTime.sec)}
            </div>
          )}
          <input
            type="range"
            min={0}
            max={Math.max(duration, 1)}
            value={Math.min(currentSeconds, Math.max(duration, 1))}
            disabled={!vlcRunning || duration <= 0}
            className="scrubber"
            onMouseMove={(e) => {
              if (duration <= 0) {
                return
              }
              const rect = e.currentTarget.getBoundingClientRect()
              const pct = Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100))
              setHoverTime({ sec: Math.round((pct / 100) * duration), pct })
            }}
            onMouseLeave={() => setHoverTime(null)}
            onChange={(event) => setDragSeconds(Number(event.target.value))}
            onMouseUp={() => {
              if (dragSeconds !== null) {
                const target = dragSeconds
                setDragSeconds(null)
                void runAction(() =>
                  playbackSyncCoordinator.performLocalPlaybackAction('seek', target)
                )
              }
            }}
            onKeyUp={() => {
              if (dragSeconds !== null) {
                const target = dragSeconds
                setDragSeconds(null)
                void runAction(() =>
                  playbackSyncCoordinator.performLocalPlaybackAction('seek', target)
                )
              }
            }}
          />
          <div className="time-labels">
            <span>{formatDuration(currentSeconds)}</span>
            <span>{duration > 0 ? formatDuration(duration) : '--:--'}</span>
          </div>
        </div>

        <div className="transport-bar">
          <div className="transport-left">
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              disabled={!vlcRunning}
              aria-label={muted ? 'Unmute' : 'Mute'}
              onClick={() =>
                window.nunaDesktop && void runAction(() => window.nunaDesktop!.setMuted(!muted))
              }
            >
              {muted || volume === 0 ? <VolumeMuteIcon /> : <VolumeOnIcon />}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              value={muted ? 0 : volume}
              disabled={!vlcRunning}
              aria-label="Local volume"
              className="volume-slider"
              onChange={(e) => {
                const val = Number(e.target.value)
                if (window.nunaDesktop) {
                  void window.nunaDesktop.setVolume(val).then(onPlaybackChange).catch(() => undefined)
                }
              }}
            />
          </div>

          <div className="transport-center">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={!vlcRunning || busy}
              onClick={() =>
                void runAction(() =>
                  playbackSyncCoordinator.performLocalPlaybackAction(
                    'seek',
                    Math.max(0, currentSeconds - 10)
                  )
                )
              }
            >
              -10s
            </button>

            <button
              type="button"
              className="btn btn-primary btn-icon-lg"
              disabled={!vlcRunning || busy}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              onClick={() =>
                void runAction(() =>
                  playbackSyncCoordinator.performLocalPlaybackAction(
                    isPlaying ? 'pause' : 'play',
                    currentSeconds
                  )
                )
              }
            >
              {isPlaying ? <PauseIcon /> : <PlayIcon />}
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={!vlcRunning || busy}
              onClick={() =>
                void runAction(() =>
                  playbackSyncCoordinator.performLocalPlaybackAction(
                    'seek',
                    duration > 0 ? Math.min(duration, currentSeconds + 10) : currentSeconds + 10
                  )
                )
              }
            >
              +10s
            </button>
          </div>

          <div className="transport-right">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              aria-label="Toggle fullscreen"
              onClick={() => void window.nunaDesktop?.toggleFullscreen()}
            >
              <MaximizeIcon />
              Fullscreen
            </button>
            <button
              type="button"
              className="btn btn-danger-soft btn-sm"
              disabled={busy}
              onClick={() => void handleClosePlayer()}
            >
              Close Player
            </button>
          </div>
        </div>

        <div className="sync-footer">
          <label className="toggle-label">
            <input
              type="checkbox"
              checked={syncState.autoDriftEnabled}
              onChange={(e) => playbackSyncCoordinator.setAutoDriftEnabled(e.target.checked)}
            />
            Auto-sync playback
          </label>
          <span className="sync-echo-pill">
            {syncState.lastSyncNote ?? 'Space: Play/Pause · ←/→: ±10s · M: Mute · F: Fullscreen'}
          </span>
        </div>
      </section>
    </div>
  )
}
