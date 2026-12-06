import { BrowserWindow, ipcMain, screen } from 'electron'
import { IPC_CHANNELS, type ViewportBounds } from '../../shared/ipc'
import { agentProcessService } from '../services/agentProcessService'
import { getLastAuthorizedMoviePath } from '../services/mediaFileService'
import { assertTrustedSender } from './security'

let registered = false
let unsubscribeStateBridge: (() => void) | null = null
let unsubscribeLocalEventBridge: (() => void) | null = null

function extractLinuxX11WindowId(win: BrowserWindow | null): number | undefined {
  if (!win || win.isDestroyed() || process.platform !== 'linux') {
    return undefined
  }
  const handle = win.getNativeWindowHandle()
  if (handle.length < 4) {
    return undefined
  }
  const xid = handle.readUInt32LE(0)
  // On Ozone Wayland without X11/XWayland, Electron returns a sentinel handle (e.g. 1).
  return xid > 1 ? xid : undefined
}

function normalizeViewportBounds(raw: unknown, win: BrowserWindow | null): ViewportBounds | undefined {
  if (!raw || typeof raw !== 'object') {
    return undefined
  }
  const candidate = raw as Partial<ViewportBounds>
  if (
    typeof candidate.x !== 'number' ||
    typeof candidate.y !== 'number' ||
    typeof candidate.width !== 'number' ||
    typeof candidate.height !== 'number'
  ) {
    return undefined
  }

  const scale =
    win && !win.isDestroyed()
      ? screen.getDisplayMatching(win.getBounds()).scaleFactor
      : 1

  return {
    x: Math.max(0, Math.round(candidate.x * scale)),
    y: Math.max(0, Math.round(candidate.y * scale)),
    width: Math.max(1, Math.round(candidate.width * scale)),
    height: Math.max(1, Math.round(candidate.height * scale)),
    visible: candidate.visible !== false
  }
}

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

  ipcMain.handle(IPC_CHANNELS.PLAYBACK_LAUNCH_SELECTED, async (event, rawViewport?: unknown) => {
    assertTrustedSender(event)
    const authorizedPath = getLastAuthorizedMoviePath()
    if (!authorizedPath) {
      throw new Error('Select a local movie file before opening the player.')
    }

    const win = BrowserWindow.fromWebContents(event.sender)
    const embedWindowId = extractLinuxX11WindowId(win)
    const viewport = normalizeViewportBounds(rawViewport, win)
    return agentProcessService.launchMovie(authorizedPath, { embedWindowId, viewport })
  })

  ipcMain.handle(IPC_CHANNELS.PLAYBACK_SET_VIEWPORT, async (event, rawViewport: unknown) => {
    assertTrustedSender(event)
    const win = BrowserWindow.fromWebContents(event.sender)
    const viewport = normalizeViewportBounds(rawViewport, win)
    if (viewport) {
      await agentProcessService.setViewport(viewport)
    }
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

  ipcMain.handle(IPC_CHANNELS.WINDOW_TOGGLE_FULLSCREEN, async (event) => {
    assertTrustedSender(event)
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || win.isDestroyed()) {
      return false
    }
    const next = !win.isFullScreen()
    win.setFullScreen(next)
    return next
  })
}

export function unregisterPlaybackStateBridge(): void {
  unsubscribeStateBridge?.()
  unsubscribeStateBridge = null
  unsubscribeLocalEventBridge?.()
  unsubscribeLocalEventBridge = null
}
