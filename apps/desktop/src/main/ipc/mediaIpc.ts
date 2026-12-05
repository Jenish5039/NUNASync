import { BrowserWindow, ipcMain } from 'electron'
import { IPC_CHANNELS } from '../../shared/ipc'
import { assertTrustedSender } from './security'
import { pickMovieFile } from '../services/mediaFileService'

let registered = false

/**
 * Registers IPC handlers for local media selection. Guarded to run once per app lifecycle.
 */
export function registerMediaIpcHandlers(): void {
  if (registered) {
    return
  }
  registered = true

  ipcMain.handle(IPC_CHANNELS.SELECT_MOVIE_FILE, async (event) => {
    assertTrustedSender(event)
    const parentWindow = BrowserWindow.fromWebContents(event.sender)
    return pickMovieFile(parentWindow)
  })
}
