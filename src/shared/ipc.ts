// 화면과 메인 프로세스 사이의 계약 (CONVENTIONS 6절). 채널 이름은 `영역:동작`.
import type { ChoiceAnswer } from './choices'
import type { NumbersFile, ReportFile, RunMessage } from './run'
import type { SampleId } from './samples'

export const CH = {
  loadNumbers: 'report:load-numbers',
  loadReport: 'report:load-report',
  loadSample: 'report:load-sample',
  run: 'report:run',
  answer: 'report:answer',
  stop: 'report:stop',
  save: 'report:save',
  /** 메인 → 화면. (runId, RunMessage) */
  message: 'report:message',
} as const

export interface SampleFiles {
  numbers: NumbersFile
  report: ReportFile
  memo: string
}

/** preload가 화면에 열어 주는 것 (window.deltadoc) */
export interface DeltadocApi {
  /** 수치 파일(xlsx·csv)을 메인이 읽는다. 메인은 마지막으로 읽은 파일을 기억했다가 실행에 쓴다 */
  loadNumbers(file: File): Promise<NumbersFile>
  /** 지난 분기 보고서(hwpx·md)를 메인이 읽어 마크다운으로 돌려준다 */
  loadReport(file: File): Promise<ReportFile>
  loadSample(id: SampleId): Promise<SampleFiles>
  /** 마지막으로 읽은 두 파일로 실행을 시작한다. 진행은 onMessage로 온다 */
  run(runId: string, memo: string): Promise<void>
  answer(runId: string, answer: ChoiceAnswer): Promise<boolean>
  stop(runId: string): Promise<void>
  /** 결과 파일을 저장할 곳을 묻고 저장한다. 취소하면 null, 저장하면 경로 */
  save(): Promise<string | null>
  /** 돌려주는 함수를 부르면 그만 듣는다 */
  onMessage(listener: (runId: string, message: RunMessage) => void): () => void
}
