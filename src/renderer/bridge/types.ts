// 화면이 바깥(파일, 실행기, 저장)과 닿는 곳. 앱은 IPC로(ipc.ts), 웹 데모는 브라우저 안에서(demo/bridge.ts) 구현한다.
// 화면 코드는 '@bridge' 만 import하고, 어느 쪽인지 모른다.
import type { SampleFiles } from '../../shared/ipc'
import type { Loaded, NumbersFile, ReportFile, RunCallbacks, RunHandle, RunOutput } from '../../shared/run'

export interface Bridge {
  /** 지난 분기 보고서 칸이 받는 확장자와 안내 글 */
  reportAccept: string
  reportHint: string
  /** 샘플 버튼 옆 안내 글 */
  sampleNote: string
  /** AI 후보를 쓸 수 있는지와 남은 횟수 안내. 웹 데모만 쓴다 (앱은 키가 메인 프로세스에 있다) */
  aiNote?(): Promise<string | null>
  saveLabel: string
  loadNumbers(file: File): Promise<NumbersFile>
  loadReport(file: File): Promise<ReportFile>
  samples: { label: string; load(): Promise<SampleFiles> }[]
  startRun(loaded: Loaded, on: RunCallbacks): RunHandle
  /** 결과 파일 이름 */
  outputName(loaded: Loaded): string
  /** 결과를 저장한다. 저장한 곳을 알려 줄 글, 취소하면 null */
  save(loaded: Loaded, out: RunOutput): Promise<string | null>
}
