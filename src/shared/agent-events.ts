// 메인 → 화면 진행 이벤트. 화면은 agent 이름으로 커서 색과 표시 이름을 정한다 (CONVENTIONS 6절).
import type { ChangeLine } from './changes'
import type { Card, ChoiceRequest, EditPlan } from './choices'

export type AgentName = 'find' | 'calc' | 'review' | 'edit' | 'editor'

/** 기획서 v0.2 7절의 단계 */
export type StepName =
  | 'read'
  | 'match'
  | 'calc'
  | 'candidates'
  | 'plan'
  | 'choose'
  | 'changes'
  | 'review'
  | 'patch'
  | 'verify'

export type Panel = 'table' | 'report' | 'side'

/** 커서가 보는 곳. target은 표의 행 ID, 보고서 블록 ID, 카드 ID 중 하나 */
export interface Where {
  panel: Panel
  target?: string
}

export interface AgentError {
  code: string // 대문자 snake_case. 화면은 code로 분기한다
  message: string
  detail?: string
}

type Body =
  | { type: 'step'; step: StepName }
  | { type: 'cursor'; step: StepName; agent: AgentName; where: Where }
  | { type: 'card'; step: StepName; agent: AgentName; card: Card }
  | { type: 'plan'; step: StepName; agent: AgentName; plan: EditPlan }
  /** 보고서를 쪽 순서대로 채운다. upTo 앞 블록까지 채웠다. target은 그 블록에서 에이전트가 간 곳 */
  | { type: 'fill'; step: StepName; agent: AgentName; upTo: number; target?: string; lines?: ChangeLine[] }
  | { type: 'wait'; step: StepName; request: ChoiceRequest }
  | { type: 'review-failed'; step: StepName; attempt: number; problems: string[] }
  | { type: 'done'; step: StepName; output: string }
  | { type: 'error'; step: StepName; error: AgentError }

/** 모든 이벤트에 1씩 늘어나는 seq가 붙는다. 작업은 done 또는 error로 끝난다 */
export type AgentEvent = Body & { seq: number }
export type AgentEventBody = Body
