import { pathToFileURL } from 'node:url'

export interface TrustedSenderOptions {
  isPackaged: boolean
  rendererUrl?: string
  prodRendererHtmlPath: string
}

/**
 * Verifies that an IPC caller frame originates from our own Electron renderer
 * (either the Vite dev server origin during development or the local bundled
 * renderer HTML file in packaged builds).
 */
export function isTrustedSenderUrl(
  senderUrl: string,
  options: TrustedSenderOptions
): boolean {
  if (!senderUrl) {
    return false
  }

  let parsedSender: URL
  try {
    parsedSender = new URL(senderUrl)
  } catch {
    return false
  }

  if (!options.isPackaged && options.rendererUrl) {
    try {
      const allowedDevOrigin = new URL(options.rendererUrl).origin
      return parsedSender.origin === allowedDevOrigin
    } catch {
      return false
    }
  }

  const expectedFileUrl = pathToFileURL(options.prodRendererHtmlPath)
  return (
    parsedSender.protocol === 'file:' &&
    parsedSender.pathname === expectedFileUrl.pathname
  )
}
