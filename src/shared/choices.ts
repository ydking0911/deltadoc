// 사용자 선택 요청(메인 → 화면)과 응답(화면 → 메인). 기획서 v0.2 6절.
import type { AgentName } from './agent-events'
import type { ChangeLine } from './changes'
import type { ChartSpec } from './charts'
import type { SourceRef } from './sources'

/** 패턴 후보 카드. evidence는 계산식과 기준, chart의 점마다 원본 위치가 붙는다. basis는 제목·계산식의 숫자가 나온 계산 결과 ID */
export interface Card {
  id: string
  agent: AgentName
  title: string
  evidence: string[]
  chart: ChartSpec
  basis?: string[]
}

/** 선택지 하나. sources는 근거가 되는 원본 위치(원인·전망은 문단, 해석은 셀), ai는 LLM이 낸 후보 표시, chart는 코드 해석의 그래프 */
export interface Option {
  id: string
  label: string
  sources?: SourceRef[]
  ai?: boolean
  chart?: ChartSpec
  /** 문장의 숫자가 나온 계산 결과 ID. 검수가 이 안에서만 숫자를 대조한다 */
  basis?: string[]
}

/** 6절 2~5번. include(1번)와 apply(6번)는 선택지 없이 예/아니오다 */
export type Question = 'wording' | 'interpretation' | 'cause' | 'outlook'

export type ChoiceRequest =
  | { id: string; kind: 'include'; card: Card }
  | { id: string; kind: Question; cardId: string; options: Option[] }
  /** problems: 이 줄들의 검수 결과(근거에 없는 숫자, 남은 지난 값). 있으면 반영할 수 없고 다시 고른다 */
  | { id: string; kind: 'apply'; cardId: string; lines: ChangeLine[]; problems: string[] }
  /**
   * 지난 분기 글 한 줄(글머리표·각주의 설명). options는 keep(그대로 두기, stale이 없을 때만)·delete(지우기), write는 고쳐 쓴 줄.
   * draft는 입력칸에 미리 넣어 둘 초안, stale은 남은 지난 값, problems는 고쳐 쓴 줄의 검수 결과(있으면 다시 쓴다)
   */
  | { id: string; kind: 'line'; location: string; before: string; draft: string; stale: string[]; options: Option[]; problems: string[] }

/** pick: 선택지 ID. include·apply는 'yes' | 'no'. write: 직접 쓴 글. skip: 비워 두기 */
export type ChoiceAnswer =
  | { requestId: string; pick: string }
  | { requestId: string; write: string }
  | { requestId: string; skip: true }

/** 카드 하나에 대해 사용자가 고른 것. 고르지 않은 칸은 null */
export interface Selection {
  card: Card
  wording: Picked
  interpretation: Picked | null
  cause: Picked | null
  outlook: Picked | null
}

export type Picked = { option: Option } | { written: string }
