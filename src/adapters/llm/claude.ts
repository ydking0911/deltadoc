// LLM 네 곳 (기획서 v0.2 7절 "LLM을 쓰는 곳"). 코드가 정한 단계에서 Claude API를 한 번 부르고, 정해진 형식(Zod)으로 받는다.
// 받은 것은 core 코드 검사(verifyPairs, checkInterpretations, checkSources, checkPolish)가 거른다. 여기서는 부르기만 한다.
// 부르다 실패하면 LLM 없이 도는 것과 같게 빈 답을 돌려준다 (실행은 멈추지 않는다).
import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod'
import llm from '../../../config/llm.json' with { type: 'json' }
import type { CalcResult } from '../../core/calculate.ts'
import type { InterpretationCandidate } from '../../core/check-llm.ts'
import type { SourceCandidate } from '../../core/find-sources.ts'
import type { Card } from '../../shared/choices'
import type { SourceRef } from '../../shared/sources'

export interface LlmUse {
  place: string
  input: number
  output: number
  ms: number
  error?: string
}

const RULES = `너는 분기 실적 보고서를 고치는 프로그램의 한 단계다. 판단은 사용자가 원본을 보고 한다. 너는 후보만 낸다.
- 주어진 자료에 없는 사실·숫자·원인을 지어내지 않는다. 확실하지 않으면 내지 않는다(빈 목록).
- 숫자는 주어진 글자 그대로 쓴다. 반올림하거나 단위를 바꾸지 않는다.
- 문장은 보고서 말투(~습니다.)로 쓴다.`

export function claudeLlm(client = new Anthropic()) {
  const uses: LlmUse[] = []

  async function ask<T extends z.ZodType>(place: string, task: string, data: string, schema: T, empty: z.infer<T>): Promise<z.infer<T>> {
    const t = Date.now()
    try {
      const res = await client.beta.messages.parse({
        model: llm.model,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: llm.effort as 'low', format: betaZodOutputFormat(schema) },
        system: `${RULES}\n\n${task}`,
        messages: [{ role: 'user', content: data }],
      })
      uses.push({ place, input: res.usage.input_tokens, output: res.usage.output_tokens, ms: Date.now() - t })
      if (res.stop_reason === 'refusal' || !res.parsed_output) throw new Error(`답을 받지 못함 (${res.stop_reason})`)
      return res.parsed_output
    } catch (e) {
      uses.push({ place, input: 0, output: 0, ms: Date.now() - t, error: (e as Error).message })
      return empty
    }
  }

  const cardList = (cards: Card[]) => cards.map((c) => `- ${c.id}: ${c.title}`).join('\n')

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

    async proposeInterpretations(cards: Card[], calc: CalcResult[]): Promise<Record<string, InterpretationCandidate[]>> {
      const r = await ask(
        '해석 후보',
        '카드마다 숫자로 확인할 수 있는 해석 문장을 1개까지 낸다(예: 매출은 늘었지만 비용이 더 늘어 이익률이 떨어졌습니다). 근거로 쓴 계산 결과 ID를 basis에 모두 넣는다. 문장의 숫자는 basis 계산 결과의 값이어야 하고, 증가·감소 방향이 값의 부호와 맞아야 한다. 카드 제목을 되풀이하는 문장은 내지 않는다. 낼 것이 없으면 그 카드는 뺀다.',
        `카드:\n${cardList(cards)}\n\n계산 결과 (ID | 값 | 단위):\n${calc.map((c) => `${c.id} | ${+c.value.toFixed(4)} | ${c.unit}`).join('\n')}`,
        z.object({ cards: z.array(z.object({ cardId: z.string(), candidates: z.array(z.object({ label: z.string(), basis: z.array(z.string()) })) })) }),
        { cards: [] },
      )
      return Object.fromEntries(r.cards.map((c) => [c.cardId, c.candidates]))
    },

    async proposeSources(cards: Card[], paragraphs: SourceRef[]): Promise<Record<string, SourceCandidate[]>> {
      const r = await ask(
        '원인·전망 후보',
        '카드마다 그 변화의 원인(cause)과 앞으로의 전망·계획(outlook)을 자료 문단에서 찾아 보고서 문장으로 옮긴다. 문단이 그 카드의 항목과 변화를 직접 말할 때만 낸다. paragraphs에는 근거 문단 번호를 주어진 그대로(예: memo:p1) 넣는다. 지난 분기 보고서 문단은 지난 분기 이야기이므로, 이번 분기에도 그대로 맞는 전망·계획일 때만 쓴다.',
        `카드:\n${cardList(cards)}\n\n자료 문단:\n${paragraphs.map((p) => `[${p.file}:${p.at}] ${p.text}`).join('\n')}`,
        z.object({
          cards: z.array(z.object({ cardId: z.string(), candidates: z.array(z.object({ kind: z.enum(['cause', 'outlook']), label: z.string(), paragraphs: z.array(z.string()) })) })),
        }),
        { cards: [] },
      )
      return Object.fromEntries(r.cards.map((c) => [c.cardId, c.candidates]))
    },

    async polish(chosen: string[], lastParagraph: string) {
      const r = await ask(
        '문장 다듬기',
        '사용자가 고른 문장들을 순서대로 한 문단으로 자연스럽게 잇는다. 접속어와 조사만 다듬는다. 고른 문장에 없는 내용·숫자를 넣지 않고, 문장 수를 늘리지 않는다. 지난 분기 문단이 있으면 그 말투를 따른다.',
        `고른 문장:\n${chosen.map((c, k) => `${k + 1}. ${c}`).join('\n')}\n\n지난 분기 문단:\n${lastParagraph || '(없음)'}`,
        z.object({ paragraph: z.string() }),
        { paragraph: '' },
      )
      return r.paragraph
    },
  }
}
