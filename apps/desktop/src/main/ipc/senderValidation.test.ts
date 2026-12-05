import { describe, expect, it } from 'vitest'
import { isTrustedSenderUrl } from './senderValidation'

describe('isTrustedSenderUrl', () => {
  const prodHtmlPath = '/opt/nunasync/out/renderer/index.html'

  it('accepts the matching Vite dev server origin when unpackaged', () => {
    expect(
      isTrustedSenderUrl('http://localhost:5173/index.html', {
        isPackaged: false,
        rendererUrl: 'http://localhost:5173',
        prodRendererHtmlPath: prodHtmlPath
      })
    ).toBe(true)
  })

  it('rejects external origins in dev mode', () => {
    expect(
      isTrustedSenderUrl('https://evil.example.com', {
        isPackaged: false,
        rendererUrl: 'http://localhost:5173',
        prodRendererHtmlPath: prodHtmlPath
      })
    ).toBe(false)
  })

  it('accepts only the bundled local renderer HTML file when packaged', () => {
    expect(
      isTrustedSenderUrl(`file://${prodHtmlPath}`, {
        isPackaged: true,
        rendererUrl: 'http://localhost:5173',
        prodRendererHtmlPath: prodHtmlPath
      })
    ).toBe(true)

    expect(
      isTrustedSenderUrl('file:///tmp/untrusted.html', {
        isPackaged: true,
        prodRendererHtmlPath: prodHtmlPath
      })
    ).toBe(false)
  })

  it('rejects empty or malformed URLs', () => {
    expect(
      isTrustedSenderUrl('', {
        isPackaged: false,
        rendererUrl: 'http://localhost:5173',
        prodRendererHtmlPath: prodHtmlPath
      })
    ).toBe(false)

    expect(
      isTrustedSenderUrl('not-a-valid-url', {
        isPackaged: true,
        prodRendererHtmlPath: prodHtmlPath
      })
    ).toBe(false)
  })
})
