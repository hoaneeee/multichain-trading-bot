// ============================================================
// Electron Main Process — App entry point
// ============================================================

import { app, BrowserWindow, shell, ipcMain } from 'electron'
import { join } from 'path'
import { appendFileSync, writeFileSync, statSync } from 'fs'
import { electronApp, optimizer, is } from '@electron-toolkit/utils'
import { registerIPCHandlers } from './ipc/handlers'
import { chainManager } from './services/chain-adapters'

// ── File logging: tee all main-process console output to a fixed file so issues ──
// ── can be diagnosed from the log without copy/pasting. Path: <home>/vquant-debug.log ──
try {
  const LOG_PATH = join(app.getPath('home'), 'vquant-debug.log')
  // Truncate if it grew past ~10MB, else keep appending across sessions
  try { if (statSync(LOG_PATH).size > 10_000_000) writeFileSync(LOG_PATH, '') } catch {}
  appendFileSync(LOG_PATH, `\n=== VQuant session started ${new Date().toISOString()} ===\n`)
  const orig = { log: console.log.bind(console), warn: console.warn.bind(console), error: console.error.bind(console) }
  const tee = (level: string, fn: (...a: any[]) => void) => (...args: any[]) => {
    fn(...args)
    try {
      const line = args.map(a => (typeof a === 'string' ? a : (() => { try { return JSON.stringify(a) } catch { return String(a) } })())).join(' ')
      appendFileSync(LOG_PATH, `[${new Date().toISOString()}] [${level}] ${line}\n`)
    } catch { /* ignore log write errors */ }
  }
  console.log = tee('LOG', orig.log)
  console.warn = tee('WARN', orig.warn)
  console.error = tee('ERROR', orig.error)
  orig.log(`[VQuant] 📝 Debug log file: ${LOG_PATH}`)
} catch { /* file logging unavailable — app continues normally */ }

function createWindow(): void {
  const mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1200,
    minHeight: 700,
    show: false,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#0a0e1a',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow.show()
  })

  mainWindow.webContents.setWindowOpenHandler((details) => {
    shell.openExternal(details.url)
    return { action: 'deny' }
  })

  // Window control handlers for frameless window
  ipcMain.on('app:minimize', () => {
    mainWindow.minimize()
  })

  ipcMain.on('app:maximize', () => {
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize()
    } else {
      mainWindow.maximize()
    }
  })

  ipcMain.on('app:close', () => {
    mainWindow.close()
  })

  // Register all IPC handlers (wallet, chain, etc.)
  registerIPCHandlers(mainWindow)

  // Auto-connect to chains in background
  chainManager.connectAll().then(() => {
    console.log('[App] Chain auto-connect complete')
  }).catch((err) => {
    console.warn('[App] Some chains failed to connect:', err)
  })

  // Dev server in development, static files in production
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

app.whenReady().then(() => {
  electronApp.setAppUserModelId('com.vquant.trading-bot')

  app.on('browser-window-created', (_, window) => {
    optimizer.watchWindowShortcuts(window)
  })

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    chainManager.disconnectAll().finally(() => {
      app.quit()
    })
  }
})
