import { dialog, type BrowserWindow, type FileFilter } from 'electron'
import type { SelectMovieFileResult } from '../../shared/ipc'
import { inspectMovieFile } from './mediaFileInspector'

const VIDEO_FILE_FILTERS: FileFilter[] = [
  {
    name: 'Video Files',
    extensions: ['mp4', 'mkv', 'avi', 'mov', 'webm', 'm4v', 'ts']
  },
  {
    name: 'All Files',
    extensions: ['*']
  }
]

// Tracks the most recent file explicitly chosen by the user via the native OS dialog.
// Later milestones can use this to authorize playback without trusting arbitrary renderer paths.
let lastAuthorizedMoviePath: string | null = null

export function getLastAuthorizedMoviePath(): string | null {
  return lastAuthorizedMoviePath
}

/**
 * Opens a native OS file picker and returns basic filesystem metadata for the chosen file.
 */
export async function pickMovieFile(
  parentWindow: BrowserWindow | null
): Promise<SelectMovieFileResult> {
  const options = {
    title: 'Select Local Movie File',
    properties: ['openFile'] as Array<'openFile'>,
    filters: VIDEO_FILE_FILTERS
  }

  const result = parentWindow
    ? await dialog.showOpenDialog(parentWindow, options)
    : await dialog.showOpenDialog(options)

  if (result.canceled || result.filePaths.length === 0) {
    return { canceled: true }
  }

  const chosenPath = result.filePaths[0]
  const file = await inspectMovieFile(chosenPath)
  lastAuthorizedMoviePath = file.filePath

  return {
    canceled: false,
    file
  }
}
