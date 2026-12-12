// 웹 데모의 브리지. 앱에서 메인 프로세스가 하는 일을 브라우저 안에서 한다.
// 앱과 다른 점: 보고서는 HWPX 대신 마크다운(kordoc이 바꾼 모양)을 넣고, 결과도 마크다운으로 내려받는다. LLM은 데모 서버를 거친다(demo/ai.ts).
import type { Bridge } from '../src/renderer/bridge/types'
import type { Loaded } from '../src/shared/run'
import { aiNote } from './ai'
import { loadNumbers, samples } from './load'
import { startRun } from './run'

const outputName = (loaded: Loaded) => `${loaded.reportName.replace(/\.\w+$/, '')}.이번분기.md`

export const bridge: Bridge = {
  reportAccept: '.md,.txt',
  reportHint: 'md (앱에서는 HWPX를 kordoc으로 읽어 이 모양으로 바꿉니다)',
  sampleNote: 'AI를 쓸 수 없을 때 한빛의 원인·전망 후보는 저장해 둔 예시 AI 응답입니다',
  aiNote,
  saveLabel: '마크다운 내려받기',
  loadNumbers: async (file) => loadNumbers(file.name, await file.arrayBuffer()),
  loadReport: async (file) => ({ name: file.name, text: await file.text() }),
  samples,
  startRun,
  outputName,
  async save(loaded, out) {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([out.markdown], { type: 'text/markdown' }))
    a.download = outputName(loaded)
    a.click()
    return null
  },
}
