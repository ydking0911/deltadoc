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

/** 편집장이 정한 계획 (기획서 7절 5단계). stories 순서대로 묻고, skipped는 묻지 않는다. requests는 사용자에게 더 달라고 하는 자료 */
export interface EditPlan {
  stories: { title: string; cardIds: string[]; reason: string }[]
  skipped: { cardId: string; reason: string }[]
  requests: string[]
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
  /** 보여주기 선택지의 표. 첫 행이 머리 */
  table?: string[][]
}

/** 문장 질문. 표현을 비우면 문장을 넣지 않는다 */
export type Question = 'wording' | 'interpretation' | 'cause' | 'outlook'

/** 이야기 하나에 대해 묻는 순서: 쓸 데이터(data) → 그래프·표(view) → 문장(Question) → 반영(apply) */
export type ChoiceRequest =
  /** 이야기의 카드 중 쓸 것을 여러 개 고른다. 하나도 고르지 않으면 이 이야기를 다루지 않는다 */
  | { id: string; kind: 'data'; story: { title: string; reason: string }; cards: Card[] }
  /** 고른 데이터를 어떤 그래프나 표로 보일지. 선택지에 chart 또는 table이 붙고, 둘 다 없으면 문장만이다 */
  /** label·location이 있으면 보고서의 표·차트 블록 하나를 어떻게 채울지 묻는 것이다 */
  | { id: string; kind: 'view'; cardIds: string[]; options: Option[]; label?: string; location?: string }
  | { id: string; kind: Question; cardId: string; options: Option[] }
  /** problems: 이 줄들의 검수 결과(근거에 없는 숫자, 남은 지난 값). 있으면 반영할 수 없고 다시 고른다 */
  | { id: string; kind: 'apply'; cardId: string; lines: ChangeLine[]; problems: string[]; view: Option }
  /**
   * 수치 파일에 값이 없어 비울 표·차트 칸, 또는 채우지 못한 글 칸(지난 설명)·발표일. 사람이 적거나(write. 표 칸은 숫자) 비워 둔다(skip).
   * label은 "영업비용 · 인건비 · 3Q23" 같은 칸 이름. options: 글 칸이면 그 쪽 항목의 원인·전망 후보(메모 출처, LLM이 찾고 코드가 출처를 확인한 것). 고르면(pick) 그 문장이 들어간다
   */
  /** 쓸 데이터를 고르고 양식의 자리(slots)에 끌어다 놓는다. 답은 place */
  | { id: string; kind: 'place'; cards: Card[]; slots: { location: string; label: string; before: string }[] }
  /** 빈 칸 묻기. slot: 표·차트 값(cell), 설명 글(text), 발표일(date). 화면이 무엇을 적을지 다르게 묻는다 */
  | { id: string; kind: 'fill'; location: string; slot: 'cell' | 'text' | 'date'; label: string; before: string; options?: Option[] }

/** pick: 선택지 ID. apply는 'yes' | 'no'. picks: data에서 고른 카드 ID들. write: 직접 쓴 글. skip: 비워 두기 */
export type ChoiceAnswer =
  | { requestId: string; pick: string }
  | { requestId: string; picks: string[] }
  | { requestId: string; write: string }
  | { requestId: string; skip: true }
  | { requestId: string; place: { cardId: string; location: string }[] }

/** 카드 하나에 대해 사용자가 고른 것. 고르지 않은 칸은 null. card는 고른 표현이 나온 카드 */
export interface Selection {
  card: Card
  view?: Option
  wording: Picked
  interpretation: Picked | null
  cause: Picked | null
  outlook: Picked | null
}

export type Picked = { option: Option } | { written: string }
