export const IPC_CHANNELS = {
  SELECT_MOVIE_FILE: 'nuna:dialog:select-movie-file',
  PLAYBACK_LAUNCH_SELECTED: 'nuna:playback:launch-selected',
  PLAYBACK_SET_VIEWPORT: 'nuna:playback:set-viewport',
  PLAYBACK_SET_VOLUME: 'nuna:playback:set-volume',
  PLAYBACK_SET_MUTE: 'nuna:playback:set-mute',
  PLAYBACK_PLAY: 'nuna:playback:play',
  PLAYBACK_PAUSE: 'nuna:playback:pause',
  PLAYBACK_SEEK: 'nuna:playback:seek',
  PLAYBACK_STOP: 'nuna:playback:stop',
  PLAYBACK_GET_STATE: 'nuna:playback:get-state',
  PLAYBACK_STATE_CHANGED: 'nuna:playback:state-changed',
  PLAYBACK_LOCAL_EVENT: 'nuna:playback:local-event',
  WINDOW_TOGGLE_FULLSCREEN: 'nuna:window:toggle-fullscreen'
} as const

export interface ViewportBounds {
  x: number
  y: number
  width: number
  height: number
  visible: boolean
}

export interface SelectedMovieFile {
  filePath: string
  fileName: string
  extension: string
  sizeBytes: number
  formattedSize: string
  sampleHash: string
  lastModifiedIso: string
}

export type SelectMovieFileResult =
  | { canceled: true }
  | { canceled: false; file: SelectedMovieFile }

export type VlcPlaybackStatus = 'playing' | 'paused' | 'stopped'

export interface LocalPlaybackEvent {
  type: 'play' | 'pause' | 'seek'
  timeSec: number
  detectedAtIso: string
}

export interface PlaybackStateSnapshot {
  agentConnected: boolean
  vlcRunning: boolean
  embedded: boolean
  status: VlcPlaybackStatus
  timeSec: number
  lengthSec: number
  position: number
  rate: number
  volume: number
  muted: boolean
  loadedFilePath: string | null
  lastLocalEvent: LocalPlaybackEvent | null
  error: string | null
}
