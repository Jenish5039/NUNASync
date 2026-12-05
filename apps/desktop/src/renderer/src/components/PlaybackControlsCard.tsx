import { useEffect, useState } from 'react'
import type { PlaybackStateSnapshot } from '../../../shared/ipc'
import {
  playbackSyncCoordinator,
  type SyncCoordinatorState
} from '../services/playbackSyncCoordinator'
import { PauseIcon, PlayIcon } from './Icons'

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
  syncState: SyncCoordinatorState
}

export function PlaybackControlsCard({
  hasSelectedMovie,
  syncState
}: PlaybackControlsCardProps) {
  const [playback, setPlayback] = useState<PlaybackStateSnapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [dragSeconds, setDragSeconds] = useState<number | null>(null)

  useEffect(() => {
    const bridge = window.nunaDesktop
    if (!bridge) {
      return
    }

    void bridge.getPlaybackState().then(setPlayback).catch(() => undefined)
    return bridge.onPlaybackState((snapshot) => {
      setPlayback(snapshot)
      if (snapshot.error) {
        setErrorMessage(snapshot.error)
      }
    })
  }, [])

  async function runAction(
    action: () => Promise<PlaybackStateSnapshot | null>
  ): Promise<void> {
    setBusy(true)
    setErrorMessage(null)
    try {
      const next = await action()
      if (next) {
        setPlayback(next)
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Playback command failed.')
    } finally {
      setBusy(false)
    }
  }

  const vlcRunning = Boolean(playback?.vlcRunning)
  const isPlaying = vlcRunning && playback?.status === 'playing'
  const duration = playback?.lengthSec ?? 0
  const currentSeconds = dragSeconds ?? playback?.timeSec ?? 0

  function renderVlcPill() {
    if (!vlcRunning) {
      return <span className="pill">VLC not open</span>
    }
    if (isPlaying) {
      return (
        <span className="pill pill-success">
          <span className="dot" />
          Playing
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
    <section className="card player-card">
      <div className="card-header">
        <div className="step-label">
          <span className={`step-num ${vlcRunning ? 'done' : ''}`}>3</span>
          <h2 className="card-title">Watch Together</h2>
        </div>
        {renderVlcPill()}
      </div>

      {errorMessage && <div className="alert-error">{errorMessage}</div>}

      <div className="timeline-wrap">
        <input
          type="range"
          min={0}
          max={Math.max(duration, 1)}
          value={Math.min(currentSeconds, Math.max(duration, 1))}
          disabled={!vlcRunning || duration <= 0}
          className="scrubber"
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
            className={vlcRunning ? 'btn btn-secondary' : 'btn btn-primary'}
            disabled={!hasSelectedMovie || busy}
            onClick={() =>
              window.nunaDesktop && void runAction(() => window.nunaDesktop!.launchSelectedMovie())
            }
          >
            {vlcRunning ? 'Reload VLC' : 'Open in VLC'}
          </button>
        </div>

        <div className="transport-center">
          <button
            type="button"
            className="btn btn-secondary"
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
            className="btn btn-secondary"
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
              className="btn btn-danger-soft"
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
          Auto-correct playback drift
        </label>
        <span>
          {syncState.lastSyncNote ??
            (hasSelectedMovie
              ? vlcRunning
                ? 'Ready — Play, Pause, or Seek syncs automatically'
                : 'Click "Open in VLC" to start'
              : 'Select a movie file in Step 2 first')}
        </span>
      </div>
    </section>
  )
}
