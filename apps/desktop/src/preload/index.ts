import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import {
  IPC_CHANNELS,
  type LocalPlaybackEvent,
  type PlaybackStateSnapshot,
  type SelectMovieFileResult,
  type ViewportBounds
} from '../shared/ipc'

export interface NunaDesktopBridge {
  platform: NodeJS.Platform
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

if (!process.contextIsolated) {
  throw new Error('contextIsolation must remain enabled in BrowserWindow webPreferences')
}

const desktopBridge: NunaDesktopBridge = {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node
  },
  selectMovieFile: () => ipcRenderer.invoke(IPC_CHANNELS.SELECT_MOVIE_FILE),
  launchSelectedMovie: (viewport?: ViewportBounds) =>
    ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_LAUNCH_SELECTED, viewport),
  setPlaybackViewport: (viewport: ViewportBounds) =>
    ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_SET_VIEWPORT, viewport),
  setVolume: (volume: number) => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_SET_VOLUME, volume),
  setMuted: (muted: boolean) => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_SET_MUTE, muted),
  playPlayback: () => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_PLAY),
  pausePlayback: () => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_PAUSE),
  seekPlayback: (seconds: number) => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_SEEK, seconds),
  stopPlayback: () => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_STOP),
  getPlaybackState: () => ipcRenderer.invoke(IPC_CHANNELS.PLAYBACK_GET_STATE),
  toggleFullscreen: () => ipcRenderer.invoke(IPC_CHANNELS.WINDOW_TOGGLE_FULLSCREEN),
  onPlaybackState: (listener: (snapshot: PlaybackStateSnapshot) => void) => {
    const wrapped = (_event: IpcRendererEvent, snapshot: PlaybackStateSnapshot) => {
      listener(snapshot)
    }
    ipcRenderer.on(IPC_CHANNELS.PLAYBACK_STATE_CHANGED, wrapped)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.PLAYBACK_STATE_CHANGED, wrapped)
    }
  },
  onLocalPlaybackEvent: (listener: (event: LocalPlaybackEvent) => void) => {
    const wrapped = (_event: IpcRendererEvent, localEvent: LocalPlaybackEvent) => {
      listener(localEvent)
    }
    ipcRenderer.on(IPC_CHANNELS.PLAYBACK_LOCAL_EVENT, wrapped)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.PLAYBACK_LOCAL_EVENT, wrapped)
    }
  }
}

contextBridge.exposeInMainWorld('nunaDesktop', desktopBridge)
