import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { hanbit } from '../../preview/real-data'
import { calculate } from '../../src/core/calculate'
import { checkInterpretations, checkPolish, type InterpretationCandidate } from '../../src/core/check-llm'

const calc = calculate((await hanbit()).input)
const saved = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../fixtures/llm/interpret-hanbit.json'), 'utf8')) as { cardId: string; candidates: InterpretationCandidate[] }

describe('checkInterpretations', () => {
  it('근거 ID·숫자·방향이 맞는 후보만 "AI 후보"로 남기고, 출처는 근거 계산의 원본 셀이다', () => {
    const { options, dropped } = checkInterpretations(saved.cardId, saved.candidates, calc)
    expect(options.map((o) => o.label)).toEqual([saved.candidates[0]!.label, saved.candidates[1]!.label])
    expect(options.every((o) => o.ai && o.id.startsWith('qoq:영업이익/ai/'))).toBe(true)
    expect(options[0]!.sources!.map((s) => s.at)).toContain('손익계산서!I4') // 4Q 영업비용
    expect(dropped.map((d) => d.reason)).toEqual([
      '계산 결과에 없는 근거 change:마케팅:3Q→4Q',
      '근거에 없는 숫자 24,800',
      '방향이 계산과 다름 (영업비용 감소라고 씀)',
      '근거 ID 없음',
    ])
  })

  it('같은 항목의 두 기간 방향이 다르면(연간 증가, 전분기 감소) 둘 다 맞는 말로 본다', () => {
    const at = (id: string, value: number) => ({ id, kind: id.split(':')[0], item: '결제', period: id.split(':')[2], value, unit: '%', sources: [] }) as unknown as (typeof calc)[number]
    const c = [at('rate:결제:2023→2024', 23.6), at('rate:결제:3Q24→4Q24', -4.1)]
    const basis = c.map((x) => x.id)
    const { options, dropped } = checkInterpretations('yoy:결제', [
      { label: '결제는 연간으로 23.6% 늘었지만 4분기에는 전분기보다 4.1% 줄었습니다.', basis },
    ], c)
    expect(dropped).toEqual([])
    expect(options).toHaveLength(1)
  })
})

describe('checkPolish', () => {
  const chosen = ['영업이익은 전분기 대비 38.2% 감소한 23,300백만원입니다.', '영업비용 증가(-23,800)가 가장 큰 요인입니다.']
  it('고른 문장을 이어 붙이기만 했으면 통과', () => {
    expect(checkPolish('영업이익은 영업비용 증가(-23,800)로 전분기 대비 38.2% 감소한 23,300백만원입니다.', chosen)).toEqual([])
  })
  it('없던 숫자나 문장이 붙으면 잡는다', () => {
    expect(checkPolish('영업이익은 신작 3종 부진과 영업비용 증가(-23,800)로 38.2% 감소한 23,300백만원입니다.', chosen)).toEqual(['고른 문장에 없는 숫자 "3"'])
    expect(checkPolish('영업이익은 38.2% 감소한 23,300백만원입니다. 영업비용 증가(-23,800) 때문입니다. 내년에는 회복할 전망입니다.', chosen)).toEqual(['고른 문장보다 문장이 많다'])
    expect(checkPolish('영업이익은 38.0% 감소했습니다.', chosen)).toEqual(['고른 문장에 없는 숫자 "38.0%"'])
  })
})
