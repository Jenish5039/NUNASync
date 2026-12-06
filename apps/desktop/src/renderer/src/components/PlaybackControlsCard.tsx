import { useCallback, useEffect, useState } from 'react'
import type { PlaybackStateSnapshot } from '../../../shared/ipc'
import {
  playbackSyncCoordinator,
  type SyncCoordinatorState
} from '../services/playbackSyncCoordinator'
import { PauseIcon, PlayIcon, VolumeMuteIcon, VolumeOnIcon } from './Icons'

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
  playback: PlaybackStateSnapshot | null
  syncState: SyncCoordinatorState
  onPlaybackChange: (snapshot: PlaybackStateSnapshot) => void
}

export function PlaybackControlsCard({
  hasSelectedMovie,
  isPeerConnected,
  playback,
  syncState,
  onPlaybackChange
}: PlaybackControlsCardProps) {
  const [busy, setBusy] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [dragSeconds, setDragSeconds] = useState<number | null>(null)
  const [hoverTime, setHoverTime] = useState<{ sec: number; pct: number } | null>(null)

  const vlcRunning = Boolean(playback?.vlcRunning)
  const isPlaying = vlcRunning && playback?.status === 'playing'
  const duration = playback?.lengthSec ?? 0
  const currentSeconds = dragSeconds ?? playback?.timeSec ?? 0
  const volume = playback?.volume ?? 100
  const muted = Boolean(playback?.muted)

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
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [vlcRunning, isPlaying, currentSeconds, duration, muted, runAction])

  function renderVlcPill() {
    if (!vlcRunning) {
      return <span className="pill">VLC not open</span>
    }
    if (isPlaying) {
      return (
        <span className="pill pill-success">
          <span className="dot" />
          Playing in VLC
        </span>
      )
    }
    return (
      <span className="pill pill-info">
        <span className="dot" />
        Paused in VLC
      </span>
    )
  }

  return (
    <section className="card player-dock">
      <div className="card-header">
        <div className="step-label">
          <span className={`step-num ${vlcRunning ? 'done' : ''}`}>3</span>
          <h2 className="card-title">Watch Together</h2>
        </div>
        {renderVlcPill()}
      </div>

      {errorMessage && <div className="alert-error">{errorMessage}</div>}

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
            className={vlcRunning ? 'btn btn-secondary btn-sm' : 'btn btn-primary'}
            disabled={!hasSelectedMovie || busy}
            onClick={() =>
              window.nunaDesktop && void runAction(() => window.nunaDesktop!.launchSelectedMovie())
            }
          >
            {vlcRunning ? 'Reload VLC' : 'Open in VLC'}
          </button>

          {vlcRunning && (
            <>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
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
                aria-label="Local VLC volume"
                className="volume-slider"
                onChange={(e) => {
                  const val = Number(e.target.value)
                  if (window.nunaDesktop) {
                    void window.nunaDesktop.setVolume(val).then(onPlaybackChange).catch(() => undefined)
                  }
                }}
              />
            </>
          )}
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
          {vlcRunning && (
            <button
              type="button"
              className="btn btn-danger-soft btn-sm"
              disabled={busy}
              onClick={() =>
                window.nunaDesktop && void runAction(() => window.nunaDesktop!.stopPlayback())
              }
            >
              Close VLC
            </button>
          )}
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
        <span className={syncState.lastSyncNote ? 'sync-echo-pill' : ''}>
          {syncState.lastSyncNote ??
            (vlcRunning
              ? isPeerConnected
                ? 'Play, Pause, or Seek inside VLC — your friend stays in sync'
                : 'Opened in VLC — Space: Play/Pause · ←/→: ±10s · M: Mute'
              : hasSelectedMovie
                ? 'Click "Open in VLC" to start'
                : 'Select a movie file in Step 2 first')}
        </span>
      </div>
    </section>
  )
}
