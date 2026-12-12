// 앱(Electron)의 브리지. 파일 읽기, 실행, 저장은 메인 프로세스가 하고 화면은 IPC로 주고받는다.
import type { DeltadocApi } from '../../shared/ipc'
import { sampleList } from '../../shared/samples'
import type { Bridge } from './types'

declare global {
  interface Window {
    deltadoc: DeltadocApi
  }
}

const api = () => window.deltadoc

export const bridge: Bridge = {
  reportAccept: '.hwpx,.md',
  reportHint: 'hwpx (kordoc으로 읽고, 같은 양식의 사본에 씁니다)',
  sampleNote: '한빛은 HWPX 샘플입니다. LLM 키가 없으면 원인·전망 후보는 저장해 둔 예시 AI 응답입니다',
  saveLabel: '다른 곳에 저장',
  loadNumbers: (file) => api().loadNumbers(file),
  loadReport: (file) => api().loadReport(file),
  samples: sampleList.map((s) => ({ label: s.label, load: () => api().loadSample(s.id) })),
  startRun(_loaded, on) {
    // 메인은 마지막으로 읽은 두 파일을 쓴다. 실행마다 ID를 붙여 앞 실행의 늦은 메시지가 섞이지 않게 한다
    const runId = crypto.randomUUID()
    const off = api().onMessage((id, m) => {
      if (id !== runId) return
      if (m.kind === 'event') on.event(m.event)
      else if (m.kind === 'calc') on.calc(m.calc, m.table)
      else if (m.kind === 'saved') on.saved(m.out)
      else on.dropped(m.cardId, m.dropped)
    })
    void api().run(runId, _loaded.memo)
    return {
      answer: (a) => (void api().answer(runId, a), true),
      stop: () => (off(), void api().stop(runId)),
    }
  },
  outputName: (loaded) => loaded.reportName.replace(/(\.\w+)$/, '.이번분기$1'),
  save: () => api().save(),
}
