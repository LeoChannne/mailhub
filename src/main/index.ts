import { app, BrowserWindow, nativeTheme, shell } from 'electron'
import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { registerIpc } from './ipc'
import { closeAll } from './mail/pool'
import { initPluginHost, invokePluginCommand } from './plugins'
import { IPC } from '../shared/types'

let mainWindow: BrowserWindow | null = null

/**
 * MAILHUB_CAPTURE=<png 路径> 时用于自检：窗口不显示，页面加载完成后截图并退出。
 * 正常启动不会走这条分支。
 */
const capturePath = process.env.MAILHUB_CAPTURE
const demoMode = process.env.MAILHUB_DEMO === '1'
const captureHash = process.env.MAILHUB_HASH
const captureCommand = process.env.MAILHUB_COMMAND
const logPath = process.env.MAILHUB_LOG

function log(message: string): void {
  if (!logPath) return
  try {
    appendFileSync(logPath, `${new Date().toISOString()} ${message}\n`, 'utf8')
  } catch {
    /* 日志写不进去不影响主流程 */
  }
}

// 自检模式关闭硬件加速：部分 Windows 环境 GPU 进程起不来，页面永远不出首帧
if (capturePath) app.disableHardwareAcceleration()
// 自检时可指定主题（MAILHUB_THEME=light|dark），平时跟随系统
const captureTheme = process.env.MAILHUB_THEME
if (capturePath && (captureTheme === 'light' || captureTheme === 'dark')) {
  nativeTheme.themeSource = captureTheme
}

/**
 * 显示主窗口。
 * 带 titleBarOverlay 的窗口在 Windows 上可能收不到 ready-to-show（electron#42409），
 * 所以显示动作不能只依赖这一个事件，要有兜底。
 */
function showMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (mainWindow.isVisible()) return
  mainWindow.show()
  log('main window shown')
}

function createWindow(): void {
  // 自检截图时改用假数据预加载脚本，正式运行始终用 index.js
  const preload = join(__dirname, demoMode ? '../preload/demo.js' : '../preload/index.js')
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 1000,
    minHeight: 620,
    // 自检窗口需要真实合成才能截到 iframe 内容：用完全透明且不可聚焦的窗口，不打扰桌面
    show: capturePath ? true : false,
    ...(capturePath ? { opacity: 0, focusable: false, skipTaskbar: true, alwaysOnTop: false } : {}),
    backgroundColor: '#F8FAFC',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#F8FAFC', symbolColor: '#1E293B', height: 40 },
    autoHideMenuBar: true,
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  })

  if (capturePath) {
    // 自检截图：不依赖 ready-to-show，页面加载完成后直接截，截完退出
    mainWindow.webContents.on('did-finish-load', async () => {
      log('did-finish-load')
      try {
        await new Promise((r) => setTimeout(r, 3000))
        if (captureCommand) {
          const result = await invokePluginCommand(captureCommand)
          log(`command ${captureCommand}: ${JSON.stringify(result)}`)
          await new Promise((r) => setTimeout(r, 800))
        }
        const image = await mainWindow!.webContents.capturePage()
        writeFileSync(capturePath, image.toPNG())
        const size = image.getSize()
        log(`capture written ${capturePath} ${size.width}x${size.height}`)
      } catch (err) {
        log(`capture failed ${err instanceof Error ? err.message : String(err)}`)
      } finally {
        app.exit(0)
      }
    })
    mainWindow.webContents.on('did-fail-load', (_event, code, description, url) => {
      log(`did-fail-load ${code} ${description} ${url}`)
    })
    mainWindow.webContents.on('render-process-gone', (_event, details) => {
      log(`render-process-gone ${details.reason}`)
      app.exit(2)
    })
    mainWindow.webContents.on('console-message', (_event, level, message) => {
      log(`renderer[${level}] ${message}`)
    })
  } else {
    mainWindow.on('ready-to-show', () => {
      log('ready-to-show')
      showMainWindow()
    })
    // 兜底一：页面加载完成后 1.2 秒仍没显示就强制显示
    mainWindow.webContents.on('did-finish-load', () => {
      log('did-finish-load')
      setTimeout(showMainWindow, 1200)
    })
    // 兜底二：加载事件都没来时，4 秒后也强制显示
    setTimeout(showMainWindow, 4000)
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  // 邮件正文里的外部链接一律走系统浏览器，不在应用内打开
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('http://127.0.0.1') && !url.startsWith('file://')) {
      event.preventDefault()
      void shell.openExternal(url)
    }
  })

  mainWindow.on('closed', () => {
    mainWindow = null
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    const file = join(__dirname, '../renderer/index.html')
    if (!existsSync(file)) {
      console.error('[main] 未找到渲染进程入口', file)
    }
    void mainWindow.loadFile(file, captureHash ? { hash: captureHash } : undefined)
  }
}

// 单实例：重复点图标只会把已有窗口拉到前面，不再起一堆后台进程
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  log('another instance is running, quitting')
  app.quit()
} else {
  app.on('second-instance', () => {
    log('second-instance')
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    showMainWindow()
    mainWindow.focus()
  })

  app.whenReady().then(() => {
    registerIpc(() => mainWindow)
    void initPluginHost((event) => {
      mainWindow?.webContents.send(IPC.pluginEvent, event)
    })
    createWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })
}

app.on('window-all-closed', () => {
  void closeAll()
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  void closeAll()
})