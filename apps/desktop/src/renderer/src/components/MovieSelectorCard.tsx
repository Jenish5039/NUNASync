import { useState } from 'react'
import type { SelectedMovieFile } from '../../../shared/ipc'
import type { MediaCompatibilityReport } from '../services/syncEngine'
import { FilmIcon } from './Icons'

interface MovieSelectorCardProps {
  selectedFile: SelectedMovieFile | null
  onMovieSelected: (file: SelectedMovieFile) => void
  compatibility: MediaCompatibilityReport
}

export function MovieSelectorCard({
  selectedFile,
  onMovieSelected,
  compatibility
}: MovieSelectorCardProps) {
  const [isSelecting, setIsSelecting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  async function handleSelectMovie(): Promise<void> {
    if (!window.nunaDesktop) {
      setErrorMessage('Desktop file picker is unavailable.')
      return
    }

    setIsSelecting(true)
    setErrorMessage(null)

    try {
      const result = await window.nunaDesktop.selectMovieFile()
      if (!result.canceled) {
        onMovieSelected(result.file)
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : 'Unable to open file.')
    } finally {
      setIsSelecting(false)
    }
  }

  function renderMatchPill() {
    switch (compatibility.status) {
      case 'match':
        return <span className="pill pill-success">Exact file match</span>
      case 'different_file':
        return <span className="pill pill-warn">Different file version</span>
      case 'duration_mismatch':
        return <span className="pill pill-error">Duration mismatch</span>
      case 'waiting_for_peer':
        return <span className="pill">Waiting for friend&apos;s movie</span>
      default:
        return null
    }
  }

  return (
    <section className="card">
      <div className="card-header">
        <div className="step-label">
          <span className={`step-num ${selectedFile ? 'done' : ''}`}>2</span>
          <h2 className="card-title">Choose Movie</h2>
        </div>

        {selectedFile && (
          <button
            type="button"
            className="btn btn-ghost"
            disabled={isSelecting}
            onClick={() => void handleSelectMovie()}
          >
            {isSelecting ? 'Opening...' : 'Change'}
          </button>
        )}
      </div>

      {errorMessage && <div className="alert-error">{errorMessage}</div>}

      {!selectedFile ? (
        <div className="dropzone">
          <div className="dropzone-icon">
            <FilmIcon />
          </div>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={isSelecting}
            onClick={() => void handleSelectMovie()}
          >
            {isSelecting ? 'Opening Picker...' : 'Choose Movie File'}
          </button>
          <p className="muted-hint">
            Your video stays on your computer—NUNASync only checks compatibility and syncs timing.
          </p>
        </div>
      ) : (
        <>
          <div className="file-summary">
            <p className="file-name">{selectedFile.fileName}</p>
            <div className="meta-row">
              <span className="meta-chip">{selectedFile.formattedSize}</span>
              <span className="meta-chip">.{selectedFile.extension}</span>
              {renderMatchPill()}
            </div>
          </div>
          <p className="muted-hint">{compatibility.summary}</p>
        </>
      )}
    </section>
  )
}
