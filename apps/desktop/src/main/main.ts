import { app, BrowserWindow, Menu, session } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'path'
import { registerMediaIpcHandlers } from './ipc/mediaIpc'
import { registerPlaybackIpcHandlers, unregisterPlaybackStateBridge } from './ipc/playbackIpc'
import { agentProcessService } from './services/agentProcessService'

let isQuitting = false

function resolveProfileName(): string | null {
  const cliFlag = process.argv.find((arg) => arg.startsWith('--profile='))
  const raw = cliFlag ? cliFlag.slice('--profile='.length) : process.env['NUNASYNC_PROFILE']
  if (!raw) {
    return null
  }
  const sanitized = raw.replace(/[^a-zA-Z0-9_-]/g, '')
  return sanitized.length > 0 ? sanitized : null
}

const activeProfile = resolveProfileName()
if (activeProfile) {
  app.setPath('userData', join(app.getPath('userData'), `profile-${activeProfile}`))
}

function applyContentSecurityPolicy(isDev: boolean, rendererUrl?: string): void {
  const devOrigin = isDev && rendererUrl ? new URL(rendererUrl).origin : ''
  const scriptSrc = isDev
    ? `script-src 'self' 'unsafe-inline' ${devOrigin}`
    : "script-src 'self'"
  const connectSrc = isDev
    ? `connect-src 'self' ${devOrigin} http://127.0.0.1:* http://localhost:* ws://127.0.0.1:* ws://localhost:* https://* wss://*`
    : "connect-src 'self' https://* wss://* http://127.0.0.1:* ws://127.0.0.1:*"

  const csp = [
    "default-src 'self'",
    scriptSrc,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    connectSrc
  ].join('; ')

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [csp]
      }
    })
  })
}

function resolveWindowIconPath(): string | undefined {
  const candidates = [
    join(process.resourcesPath, 'icon.png'),
    join(app.getAppPath(), 'build/icon.png')
  ]
  return candidates.find((candidate) => existsSync(candidate))
}

function createMainWindow(): BrowserWindow {
  const windowIcon = resolveWindowIconPath()
  const mainWindow = new BrowserWindow({
    width: 960,
    height: 680,
    minWidth: 680,
    minHeight: 540,
    backgroundColor: '#F9F9FB',
    ...(windowIcon ? { icon: windowIcon } : {}),
    autoHideMenuBar: true,
    title: activeProfile ? `NUNASync (${activeProfile})` : 'NUNASync',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  if (process.platform !== 'darwin') {
    mainWindow.removeMenu()
    mainWindow.setMenuBarVisibility(false)
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow.show()
  })

  // Prevent renderer pages from opening arbitrary popup windows or external sites.
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const allowedPrefix = rendererUrl ?? 'file://'
    if (!targetUrl.startsWith(allowedPrefix)) {
      event.preventDefault()
    }
  })

  if (!app.isPackaged && rendererUrl) {
    void mainWindow.loadURL(rendererUrl)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return mainWindow
}

app.whenReady().then(() => {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null)
  }

  const rendererUrl = process.env['ELECTRON_RENDERER_URL']
  const isDev = !app.isPackaged && Boolean(rendererUrl)

  applyContentSecurityPolicy(isDev, rendererUrl)
  registerMediaIpcHandlers()
  registerPlaybackIpcHandlers()
  createMainWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow()
    }
  })
})

app.on('before-quit', (event) => {
  if (isQuitting) {
    return
  }
  event.preventDefault()
  isQuitting = true
  unregisterPlaybackStateBridge()
  void agentProcessService.shutdown().finally(() => {
    app.quit()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})
