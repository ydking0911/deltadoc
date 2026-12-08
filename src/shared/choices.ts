// 사용자 선택 요청(메인 → 화면)과 응답(화면 → 메인). 기획서 v0.2 6절.
import type { AgentName } from './agent-events'
import type { ChangeLine } from './changes'

/** 패턴 후보 카드. evidence는 근거가 되는 왼쪽 표의 행 ID */
export interface Card {
  id: string
  agent: AgentName
  title: string
  evidence: string[]
}

/** 선택지 하나. source는 원인·전망 후보의 출처 문장, ai는 LLM이 낸 후보 표시 */
export interface Option {
  id: string
  label: string
  source?: string
  ai?: boolean
}

/** 6절 2~5번. include(1번)와 apply(6번)는 선택지 없이 예/아니오다 */
export type Question = 'wording' | 'interpretation' | 'cause' | 'outlook'

export type ChoiceRequest =
  | { id: string; kind: 'include'; card: Card }
  | { id: string; kind: Question; cardId: string; options: Option[] }
  | { id: string; kind: 'apply'; cardId: string; lines: ChangeLine[] }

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
