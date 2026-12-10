// 화면에 열어 주는 API. 화면은 Node와 파일 시스템에 직접 닿지 않고 이것만 쓴다 (CONVENTIONS 4절).
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { CH, type DeltadocApi } from '../shared/ipc'
import type { RunMessage } from '../shared/run'

const api: DeltadocApi = {
  // 화면이 고른 파일의 경로는 여기서만 꺼낼 수 있다
  loadNumbers: (file) => ipcRenderer.invoke(CH.loadNumbers, webUtils.getPathForFile(file)),
  loadReport: (file) => ipcRenderer.invoke(CH.loadReport, webUtils.getPathForFile(file)),
  loadSample: (id) => ipcRenderer.invoke(CH.loadSample, id),
  run: (runId, memo) => ipcRenderer.invoke(CH.run, runId, memo),
  answer: (runId, answer) => ipcRenderer.invoke(CH.answer, runId, answer),
  stop: (runId) => ipcRenderer.invoke(CH.stop, runId),
  save: () => ipcRenderer.invoke(CH.save),
  onMessage(listener) {
    const handler = (_e: IpcRendererEvent, runId: string, message: RunMessage) => listener(runId, message)
    ipcRenderer.on(CH.message, handler)
    return () => ipcRenderer.removeListener(CH.message, handler)
  },
}

contextBridge.exposeInMainWorld('deltadoc', api)
