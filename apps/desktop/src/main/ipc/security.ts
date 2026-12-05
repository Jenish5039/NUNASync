import { app, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { isTrustedSenderUrl } from './senderValidation'

/**
 * Throws if an IPC invoke event did not come from a trusted NUNASync frame.
 */
export function assertTrustedSender(event: IpcMainInvokeEvent): void {
  const senderUrl = event.senderFrame?.url ?? ''
  const prodRendererHtmlPath = join(__dirname, '../renderer/index.html')

  const trusted = isTrustedSenderUrl(senderUrl, {
    isPackaged: app.isPackaged,
    rendererUrl: process.env['ELECTRON_RENDERER_URL'],
    prodRendererHtmlPath
  })

  if (!trusted) {
    throw new Error(`Rejected untrusted IPC sender: ${senderUrl || '<empty>'}`)
  }
}
