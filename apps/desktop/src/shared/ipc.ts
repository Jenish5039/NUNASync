export const IPC_CHANNELS = {
  SELECT_MOVIE_FILE: 'nuna:dialog:select-movie-file',
  PLAYBACK_LAUNCH_SELECTED: 'nuna:playback:launch-selected',
  PLAYBACK_PLAY: 'nuna:playback:play',
  PLAYBACK_PAUSE: 'nuna:playback:pause',
  PLAYBACK_SEEK: 'nuna:playback:seek',
  PLAYBACK_STOP: 'nuna:playback:stop',
  PLAYBACK_GET_STATE: 'nuna:playback:get-state',
  PLAYBACK_STATE_CHANGED: 'nuna:playback:state-changed',
  PLAYBACK_LOCAL_EVENT: 'nuna:playback:local-event'
} as const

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
  status: VlcPlaybackStatus
  timeSec: number
  lengthSec: number
  position: number
  rate: number
  loadedFilePath: string | null
  lastLocalEvent: LocalPlaybackEvent | null
  error: string | null
}
