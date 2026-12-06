/// <reference types="vite/client" />
import type {
  LocalPlaybackEvent,
  PlaybackStateSnapshot,
  SelectMovieFileResult,
  ViewportBounds
} from '../../shared/ipc'

interface ImportMetaEnv {
  readonly VITE_NUNASYNC_SIGNALING_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

export interface NunaDesktopBridge {
  platform: string
  versions: {
    electron: string
    chrome: string
    node: string
  }
  selectMovieFile: () => Promise<SelectMovieFileResult>
  launchSelectedMovie: (viewport?: ViewportBounds) => Promise<PlaybackStateSnapshot>
  setPlaybackViewport: (viewport: ViewportBounds) => Promise<void>
  setVolume: (volume: number) => Promise<PlaybackStateSnapshot>
  setMuted: (muted: boolean) => Promise<PlaybackStateSnapshot>
  playPlayback: () => Promise<PlaybackStateSnapshot>
  pausePlayback: () => Promise<PlaybackStateSnapshot>
  seekPlayback: (seconds: number) => Promise<PlaybackStateSnapshot>
  stopPlayback: () => Promise<PlaybackStateSnapshot>
  getPlaybackState: () => Promise<PlaybackStateSnapshot>
  toggleFullscreen: () => Promise<boolean>
  onPlaybackState: (listener: (snapshot: PlaybackStateSnapshot) => void) => () => void
  onLocalPlaybackEvent: (listener: (event: LocalPlaybackEvent) => void) => () => void
}

declare global {
  interface Window {
    nunaDesktop?: NunaDesktopBridge
  }
}
