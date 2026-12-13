// 화면이 실행 하나를 다루는 데 쓰는 타입. 웹 데모와 앱(Electron)이 같은 화면 코드를 쓰도록 여기 둔다.
import type { CalcResult } from '../core/calculate'
import type { InterpretInput } from '../core/interpret'
import type { CellSheet, ReadResult } from '../core/read-numbers'
import type { AgentEvent } from './agent-events'
import type { ChangeLine } from './changes'
import type { ChoiceAnswer } from './choices'

/** 넣기 화면에서 읽은 수치 파일 */
export interface NumbersFile {
  name: string
  sheet: CellSheet
  read: ReadResult
}

/** 넣기 화면에서 읽은 지난 분기 보고서. text는 마크다운(HWPX는 kordoc이 바꾼 모양) */
export interface ReportFile {
  name: string
  text: string
  /** 양식 요약과 ④에서 바뀌어야 할 곳 (지난 기간의 머리글·날짜). 넣을 때 먼저 뽑는다 */
  form?: { summary: string; stale: string[] }
}

/** 시작을 누를 때 화면이 들고 있는 것 */
export interface Loaded {
  numbersName: string
  input: InterpretInput
  notes: string[]
  reportName: string
  report: string
  memo: string
}

export interface RunOutput {
  markdown: string
  lines: ChangeLine[]
  calc: CalcResult[]
  /** 저장한 파일을 ②의 양식과 대조한 문제 (쪽 넘침, 빈 칸, 지난 머리글 등) */
  form?: string[]
}

export interface RunCallbacks {
  event(e: AgentEvent): void
  calc(calc: CalcResult[], table: ChangeLine[]): void
  saved(out: RunOutput): void
  dropped(cardId: string, d: { label: string; reason: string }[]): void
}

export interface RunHandle {
  answer(a: ChoiceAnswer): boolean
  stop(): void
}

/** 메인 → 화면으로 한 채널에 실어 보내는 것. RunCallbacks 네 개와 1:1 */
export type RunMessage =
  | { kind: 'event'; event: AgentEvent }
  | { kind: 'calc'; calc: CalcResult[]; table: ChangeLine[] }
  | { kind: 'saved'; out: RunOutput }
  | { kind: 'dropped'; cardId: string; dropped: { label: string; reason: string }[] }
