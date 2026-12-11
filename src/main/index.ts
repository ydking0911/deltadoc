// Electron 메인 프로세스의 시작점. 창을 띄우고 IPC 핸들러를 붙인다.
import { app, BrowserWindow, nativeTheme } from 'electron'
import path from 'node:path'
import { registerReportIpc } from './report-ipc'

// 개발 중에는 저장소 루트의 .env.local, .env 에서 OPENAI_API_KEY 나 ANTHROPIC_API_KEY 를 읽는다 (CONVENTIONS 7절).
// 키는 메인 프로세스에만 둔다. 키가 없으면 LLM 없이 코드만으로 돈다 (report-ipc.ts).
for (const file of ['.env.local', '.env']) {
  try {
    process.loadEnvFile(path.join(app.getAppPath(), file))
  } catch {
    // 파일이 없으면 그냥 넘어간다
  }
}

nativeTheme.themeSource = 'dark'

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1180,
    minHeight: 720,
    title: 'deltadoc',
    backgroundColor: '#0d0e10',
    // 창 제목 줄을 없애고 화면의 위쪽 줄(theme.css .titlebar)을 끌어서 옮긴다. 창 단추는 그 위에 겹쳐 그린다
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0d0e10', symbolColor: '#a3a6ae', height: 48 },
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/index.cjs'),
    },
  })
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) void win.loadURL(devUrl)
  else void win.loadFile(path.join(import.meta.dirname, '../renderer/index.html'))
}

void app.whenReady().then(() => {
  registerReportIpc()
  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
