import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { calculate } from '../../src/core/calculate'
import { findPatterns, type ItemSeries } from '../../src/core/find-patterns'
import type { InterpretInput } from '../../src/core/interpret'
import { reviewNumbers } from '../../src/core/review'
import { josa, wordings } from '../../src/core/wordings'
import type { ChartPoint } from '../../src/shared/charts'
import { thresholds } from '../config'

let cell = 0
const p = (label: string, value: number): ChartPoint => ({
  label,
  value,
  sources: [{ file: 'numbers', at: `손익!B${++cell}`, text: String(value) }],
})
const item = (name: string, values: number[], extra: Partial<ItemSeries> = {}): ItemSeries => ({
  item: name,
  unit: '백만원',
  periods: values.map((v, i) => p(`${i + 2}Q`, v)), // 2Q, 3Q, 4Q ...
  ...extra,
})
const optionsFor = (input: InterpretInput) => {
  const calc = calculate(input)
  const cards = findPatterns(input, thresholds)
  return { calc, byCard: Object.fromEntries(cards.map((c) => [c.id, wordings(c, calc, input.period)])) }
}

// 합성 fixture(가상기업 한빛) 3Q → 4Q
const hanbit: InterpretInput = {
  items: [item('영업수익', [520_100, 529_500]), item('영업비용', [482_400, 506_200]), item('영업이익', [37_700, 23_300], { profit: true })],
  margin: { revenue: '영업수익', profit: '영업이익' },
}

describe('wordings', () => {
  it('A 문장은 합성 지난 분기 보고서의 문체와 같다', () => {
    const { byCard } = optionsFor(hanbit)
    const edited = readFileSync(path.resolve(import.meta.dirname, '../../fixtures/hwpx/q4-report.edited.md'), 'utf8')
    const a = byCard['qoq:영업이익']!.find((o) => o.id.endsWith('/A'))!
    expect(a.label).toBe('영업이익은 전분기 대비 38.2% 감소한 23,300백만원입니다.')
    expect(edited).toContain(a.label)
    expect(byCard['qoq:영업이익']!.find((o) => o.id.endsWith('/B'))!.label).toBe('영업이익은 전분기 대비 감소했습니다.')
  })

  it('패턴마다 A·B가 나오고, A의 숫자는 모두 자기 근거에서 나온다', () => {
    const input: InterpretInput = {
      items: [
        ...hanbit.items,
        item('순이익', [50, -30], { profit: true }),
        item('기타비용', [10, 12, 15, 40]),
        item('영업외손익', [-100, -10], { profit: true }),
        item('인건비', [1000, 1005]),
      ],
      margin: hanbit.margin,
    }
    const { calc, byCard } = optionsFor(input)
    expect(Object.keys(byCard).sort()).toEqual(
      ['flat:인건비', 'margin:영업이익', 'qoq:기타비용', 'qoq:영업외손익', 'qoq:영업이익', 'sign-flip:순이익', 'streak:기타비용'].sort(),
    )
    const labels = Object.fromEntries(Object.values(byCard).flat().map((o) => [o.id, o.label]))
    expect(labels['sign-flip:순이익/A']).toBe('순이익은 30백만원 적자로 전환했습니다.')
    expect(labels['streak:기타비용/A']).toBe('기타비용은 3분기 연속 증가해 40백만원입니다.')
    expect(labels['flat:인건비/A']).toBe('인건비는 1,005백만원으로 전분기와 비슷한 수준입니다.')
    expect(labels['qoq:영업외손익/A']).toBe('영업외손익은 전분기 대비 적자 폭이 90.0% 줄어 10백만원 적자입니다.')
    expect(labels['margin:영업이익/A']).toBe('영업이익률은 7.2%에서 4.4%로 2.8%p 하락했습니다.')
    const lines = Object.values(byCard).flat().map((o) => ({ location: o.id, before: '', after: o.label, basis: o.basis!, choiceIds: [o.id] }))
    expect(reviewNumbers(lines, calc)).toEqual([])
  })

  it('이익 항목의 적자는 "N 적자"로, 다른 항목의 음수는 부호 그대로, 증감률은 천 단위 쉼표', () => {
    const { calc, byCard } = optionsFor({
      items: [
        item('당기순손익', [-10, -20, -30, -40], { profit: true }), // 3분기 연속 감소 (적자 확대)
        item('환산차이', [-10, -10.05]), // 이익 항목이 아님
        item('기타비용', [4, 45]), // +1,025.0%
      ],
    })
    const A = (id: string) => byCard[id]!.find((o) => o.id.endsWith('/A'))!.label
    expect(A('streak:당기순손익')).toBe('당기순손익은 3분기 연속 감소해 40백만원 적자입니다.')
    expect(A('flat:환산차이')).toBe('환산차이는 -10.1백만원으로 전분기와 비슷한 수준입니다.')
    expect(A('qoq:기타비용')).toBe('기타비용은 전분기 대비 1,025.0% 증가한 45백만원입니다.')
    const lines = Object.values(byCard).flat().map((o) => ({ location: o.id, before: '', after: o.label, basis: o.basis!, choiceIds: [o.id] }))
    expect(reviewNumbers(lines, calc)).toEqual([])
  })

  it('연간 자료면 전년 대비로 쓴다', () => {
    const { byCard } = optionsFor({ period: '년', items: [item('매출액', [100, 120])] })
    expect(byCard['qoq:매출액']![0]!.label).toBe('매출액은 전년 대비 20.0% 증가한 120백만원입니다.')
  })

  it('조사: 받침에 따라 은/는, 으로/로 (ㄹ 받침은 로)', () => {
    expect([josa('영업이익', '은', '는'), josa('인건비', '은', '는'), josa('백만원', '으로', '로'), josa('달', '으로', '로'), josa('%', '으로', '로')]).toEqual([
      '은', '는', '으로', '로', '로',
    ])
  })
})

describe('reviewNumbers', () => {
  const { calc, byCard } = optionsFor(hanbit)
  const a = byCard['qoq:영업이익']!.find((o) => o.id.endsWith('/A'))!
  const line = (after: string, basis = a.basis!) => ({ location: 'p3', before: '', after, basis, choiceIds: ['c1'] })

  it('지난 분기 값이 이번 값 자리에 남으면 잡는다', () => {
    expect(reviewNumbers([line(a.label)], calc)).toEqual([])
    expect(reviewNumbers([line(a.label.replace('23,300', '37,700'))], calc)).toEqual(['p3: 근거에 없는 숫자 "37,700"'])
  })

  it('계산 결과에 없는 근거 ID를 잡는다', () => {
    expect(reviewNumbers([line('영업이익이 줄었다', ['rate:없는항목:3Q→4Q'])], calc)).toEqual(['p3: 계산 결과에 없는 근거 rate:없는항목:3Q→4Q'])
  })

  it('원인·전망 문장의 숫자는 출처 문장에 그대로 있으면 허용한다', () => {
    const quote = '메모 2: 4분기에 신작 3종을 출시했다'
    expect(reviewNumbers([line('신작 3종 출시 효과가 있었다', [quote])], calc)).toEqual([])
    expect(reviewNumbers([line('신작 4종 출시 효과가 있었다', [quote])], calc)).toEqual(['p3: 근거에 없는 숫자 "4"'])
  })
})
