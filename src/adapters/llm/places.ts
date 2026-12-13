// LLM 네 곳 (기획서 v0.2 7절 "LLM을 쓰는 곳"). 코드가 정한 단계에서 LLM을 한 번 부르고, 정해진 형식(Zod)으로 받는다.
// 받은 것은 core 코드 검사(verifyPairs, checkInterpretations, checkSources, checkPolish)가 거른다. 여기서는 부르기만 한다.
// 부르다 실패하면 LLM 없이 도는 것과 같게 빈 답을 돌려준다 (실행은 멈추지 않는다).
// 어느 회사 API로 부를지는 call 하나만 다르다 (claude.ts, openai.ts).
import { z } from 'zod'
import type { CalcResult } from '../../core/calculate.ts'
import type { InterpretationCandidate } from '../../core/check-llm.ts'
import type { SourceCandidate } from '../../core/find-sources.ts'
import type { PlanContext } from '../../core/edit-plan.ts'
import type { Card, EditPlan } from '../../shared/choices'
import type { SourceRef } from '../../shared/sources'

export interface LlmUse {
  place: string
  input: number
  output: number
  ms: number
  error?: string
}

/** 한 번 부르기. system은 규칙 + 할 일, data는 자료. 답이 없거나 거절이면 throw */
export type LlmCall = <T extends z.ZodType>(system: string, data: string, schema: T) => Promise<{ parsed: z.infer<T>; input: number; output: number }>

const RULES = `너는 분기 실적 보고서를 쓰는 프로그램의 에이전트 중 하나다. 너는 근거를 대고 판단해 제안한다. 보고서에 들어갈지와 어떻게 들어갈지의 최종 결정은 사용자가 원본을 보고 한다.
- 주어진 자료에 없는 사실·숫자·원인을 지어내지 않는다. 확실하지 않으면 내지 않는다(빈 목록).
- 숫자는 주어진 글자 그대로 쓴다. 반올림하거나 단위를 바꾸지 않는다.
- 문장은 보고서 말투(~습니다.)로 쓴다.`

/** 네 곳이 쓰는 것만. 웹 데모는 브라우저가 이것만 서버로 보낸다 (server/app.ts) */
export type CardItem = Pick<Card, 'id' | 'title'>
export type CalcItem = Pick<CalcResult, 'id' | 'value' | 'unit'>

export function llmPlaces(call: LlmCall) {
  const uses: LlmUse[] = []

  async function ask<T extends z.ZodType>(place: string, task: string, data: string, schema: T, empty: z.infer<T>): Promise<z.infer<T>> {
    const t = Date.now()
    try {
      const r = await call(`${RULES}\n\n${task}`, data, schema)
      uses.push({ place, input: r.input, output: r.output, ms: Date.now() - t })
      return r.parsed
    } catch (e) {
      uses.push({ place, input: 0, output: 0, ms: Date.now() - t, error: (e as Error).message })
      return empty
    }
  }

  // 보고서에 쓰는 자릿수(소수 한 자리)로 준다. 받은 글자를 그대로 쓰므로 더 주면 "2.6193%p", "34.32억원"을 쓴다
  const shown = (c: CalcItem) => +c.value.toFixed(1)
  const cardList = (cards: CardItem[]) => cards.map((c) => `- ${c.id}: ${c.title}`).join('\n')

  return {
    uses,

    async proposePairs(numberItems: string[], reportItems: string[]) {
      const r = await ask(
        '항목 짝',
        '수치 파일 항목과 보고서 표 항목 중 같은 것을 가리키는 이름 짝을 낸다. 뜻이 같을 때만 짝짓는다(예: 매출 = 영업수익). 비슷하기만 한 것(영업이익과 EBITDA, 매출과 거래액)은 짝짓지 않는다. 이름은 주어진 글자 그대로 쓴다.',
        `수치 파일 항목:\n${numberItems.join('\n')}\n\n짝을 못 찾은 보고서 항목:\n${reportItems.join('\n')}`,
        z.object({ pairs: z.array(z.object({ numbers: z.string(), report: z.string() })) }),
        { pairs: [] },
      )
      return r.pairs
    },

    async proposeInterpretations(cards: CardItem[], calc: CalcItem[]): Promise<Record<string, InterpretationCandidate[]>> {
      const r = await ask(
        '해석 후보',
        '카드마다 숫자로 확인할 수 있는 해석 문장을 1개까지 낸다(예: 매출은 늘었지만 비용이 더 늘어 이익률이 떨어졌습니다). 근거로 쓴 계산 결과 ID를 basis에 모두 넣는다. 문장의 숫자는 basis 계산 결과의 값이어야 하고, 증가·감소 방향이 값의 부호와 맞아야 한다. 카드 제목을 되풀이하는 문장은 내지 않는다. 낼 것이 없으면 그 카드는 뺀다.',
        `카드:\n${cardList(cards)}\n\n계산 결과 (ID | 값 | 단위):\n${calc.map((c) => `${c.id} | ${shown(c)} | ${c.unit}`).join('\n')}`,
        z.object({ cards: z.array(z.object({ cardId: z.string(), candidates: z.array(z.object({ label: z.string(), basis: z.array(z.string()) })) })) }),
        { cards: [] },
      )
      return Object.fromEntries(r.cards.map((c) => [c.cardId, c.candidates]))
    },

    async proposeSources(cards: CardItem[], paragraphs: SourceRef[]): Promise<Record<string, SourceCandidate[]>> {
      const r = await ask(
        '원인·전망 후보',
        '카드마다 그 변화의 원인(cause)과 앞으로의 전망·계획(outlook)을 자료 문단에서 찾아 보고서 문장으로 옮긴다. label은 "~습니다."로 끝나는 완전한 문장이다(예: 연말 기획전으로 온라인몰 거래액이 늘었습니다.). 문단이 그 카드의 항목(또는 그 항목을 이루는 하위 항목)과 변화를 직접 말할 때만 낸다. 한 문단이 여러 카드의 원인이면 카드마다 낸다(예: 온라인몰 문단은 온라인몰 카드와 커머스 부문 카드 모두). paragraphs에는 근거 문단 번호를 주어진 그대로(예: memo:p1) 넣는다. 지난 분기 보고서 문단은 지난 분기 이야기이므로, 이번 분기에도 그대로 맞는 전망·계획일 때만 쓴다.',
        `카드:\n${cardList(cards)}\n\n자료 문단:\n${paragraphs.map((p) => `[${p.file}:${p.at}] ${p.text}`).join('\n')}`,
        z.object({
          cards: z.array(z.object({ cardId: z.string(), candidates: z.array(z.object({ kind: z.enum(['cause', 'outlook']), label: z.string(), paragraphs: z.array(z.string()) })) })),
        }),
        { cards: [] },
      )
      return Object.fromEntries(r.cards.map((c) => [c.cardId, c.candidates]))
    },

    async proposePlan(cards: Card[], ctx: PlanContext): Promise<EditPlan> {
      return ask(
        '편집 계획',
        `너는 편집장이다. 코드 규칙이 찾은 패턴 카드를 보고 이번 분기 보고서에서 다룰 이야기를 정한다.
- 보고서는 사람이 읽는다. 카드를 다 쓰면 같은 말이 되풀이된다. 꼭 필요한 이야기만 고른다. 이야기는 많아야 10개, 다루는 카드는 많아야 15개다.
- 한 이야기는 한 항목(이익이면 이익률까지)이다. 같은 항목의 카드가 여럿이면 가장 중요한 한두 개만 넣고 나머지는 다루지 않는다(예: 전분기 대비가 크면 같은 방향의 연속 증가 카드는 같은 말이라 뺀다).
- 읽는 사람에게 중요한 순서로 놓는다: 매출·이익처럼 금액이 크고 지난 보고서가 다루는 항목을 앞에. 금액이 작아 변화율만 큰 항목(법인세비용, 기타수익 등)은 다루지 않는다.
- 지난 보고서가 문장으로 다루는 항목(mentioned)은 적어도 한 카드를 다룬다.
- 다루지 않을 카드는 skipped에 이유와 함께 넣는다. 모든 카드 ID는 stories나 skipped 중 한 곳에 한 번만 넣는다.
- title은 이야기 이름(짧은 명사구), reason은 왜 다루는지 또는 왜 빼는지 한 문장이다. 숫자는 주어진 그대로 쓴다.
- 금액이 크거나 지난 보고서가 다루는 변화인데 메모에 원인이 없으면, requests에 사용자에게 물을 말을 넣는다 (예: 마케팅비가 전분기보다 크게 는 이유를 메모에 적어 주세요). 없으면 빈 목록.`,
        [
          `카드:\n${cardList(cards)}`,
          `항목의 이번 값:\n${ctx.items.map((s) => `${s.item} ${(+s.value.toFixed(1)).toLocaleString('ko-KR')} ${s.unit}`).join('\n')}`,
          `합계 구조:\n${ctx.breakdowns.join('\n') || '(없음)'}`,
          `지난 보고서가 문장으로 다루는 항목(mentioned): ${ctx.mentioned.join(', ') || '(없음)'}`,
          `지난 보고서 제목:\n${ctx.headings.join('\n')}`,
          `메모:\n${ctx.memo || '(없음)'}`,
        ].join('\n\n'),
        z.object({
          stories: z.array(z.object({ title: z.string(), cardIds: z.array(z.string()), reason: z.string() })),
          skipped: z.array(z.object({ cardId: z.string(), reason: z.string() })),
          requests: z.array(z.string()),
        }),
        { stories: [], skipped: [], requests: [] },
      )
    },

    async polish(chosen: string[], lastParagraph: string) {
      const r = await ask(
        '문장 다듬기',
        '사용자가 고른 문장들을 순서대로 한 문단으로 자연스럽게 잇는다. 접속어와 조사만 다듬는다. 고른 문장에 없는 내용·숫자를 넣지 않고, 문장 수를 늘리지 않는다. 지난 분기 문단이 있으면 그 말투(어미, 문장 길이)만 따르고, 글머리 표시(- )나 (YoY)·(QoQ) 같은 표기는 붙이지 않는다.',
        `고른 문장:\n${chosen.map((c, k) => `${k + 1}. ${c}`).join('\n')}\n\n지난 분기 문단:\n${lastParagraph || '(없음)'}`,
        z.object({ paragraph: z.string() }),
        { paragraph: '' },
      )
      return r.paragraph
    },
  }
}
