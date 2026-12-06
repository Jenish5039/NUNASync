import { BrowserWindow, ipcMain } from 'electron'
import { IPC_CHANNELS } from '../../shared/ipc'
import { agentProcessService } from '../services/agentProcessService'
import { getLastAuthorizedMoviePath } from '../services/mediaFileService'
import { assertTrustedSender } from './security'

let registered = false
let unsubscribeStateBridge: (() => void) | null = null
let unsubscribeLocalEventBridge: (() => void) | null = null

/**
 * Registers playback IPC handlers and forwards agent state & local-change events to open windows.
 */
export function registerPlaybackIpcHandlers(): void {
  if (registered) {
    return
  }
  registered = true

  unsubscribeStateBridge = agentProcessService.onStateChange((snapshot) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.PLAYBACK_STATE_CHANGED, snapshot)
      }
    }
  })

  unsubscribeLocalEventBridge = agentProcessService.onLocalEvent((localEvent) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(IPC_CHANNELS.PLAYBACK_LOCAL_EVENT, localEvent)
      }
    }
  })

  ipcMain.handle(IPC_CHANNELS.PLAYBACK_LAUNCH_SELECTED, async (event) => {
    assertTrustedSender(event)
    const authorizedPath = getLastAuthorizedMoviePath()
    if (!authorizedPath) {
      throw new Error('Select a local movie file before launching VLC.')
    }
    return agentProcessService.launchMovie(authorizedPath)
  })

  ipcMain.handle(IPC_CHANNELS.PLAYBACK_SET_VOLUME, async (event, volume: unknown) => {
    assertTrustedSender(event)
    if (typeof volume !== 'number' || !Number.isFinite(volume)) {
      throw new RangeError('Volume must be a finite number between 0 and 100.')
    }
    return agentProcessService.setVolume(Math.min(100, Math.max(0, Math.round(volume))))
  })

  ipcMain.handle(IPC_CHANNELS.PLAYBACK_SET_MUTE, async (event, muted: unknown) => {
    assertTrustedSender(event)
    return agentProcessService.setMuted(Boolean(muted))
  })

  ipcMain.handle(IPC_CHANNELS.PLAYBACK_PLAY, async (event) => {
    assertTrustedSender(event)
    return agentProcessService.play()
  })

  ipcMain.handle(IPC_CHANNELS.PLAYBACK_PAUSE, async (event) => {
    assertTrustedSender(event)
    return agentProcessService.pause()
  })

  ipcMain.handle(IPC_CHANNELS.PLAYBACK_SEEK, async (event, seconds: unknown) => {
    assertTrustedSender(event)
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
      throw new RangeError('Seek position must be a non-negative finite number of seconds.')
    }
    return agentProcessService.seek(seconds)
  })

  ipcMain.handle(IPC_CHANNELS.PLAYBACK_STOP, async (event) => {
    assertTrustedSender(event)
    return agentProcessService.stop()
  })

  ipcMain.handle(IPC_CHANNELS.PLAYBACK_GET_STATE, async (event) => {
    assertTrustedSender(event)
    return agentProcessService.getSnapshot()
  })
}

export function unregisterPlaybackStateBridge(): void {
  unsubscribeStateBridge?.()
  unsubscribeStateBridge = null
  unsubscribeLocalEventBridge?.()
  unsubscribeLocalEventBridge = null
}
