import { describe, expect, it } from 'vitest'
import { calculate } from '../../src/core/calculate'
import { missingBasis, numbersIn, unmatchedNumbers } from '../../src/core/check-numbers'
import { findPatterns, type ItemSeries } from '../../src/core/find-patterns'
import { interpret, type InterpretInput } from '../../src/core/interpret'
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
  periods: values.map((v, i) => p(`${i + 1}Q`, v)),
  ...extra,
})
// 합성: 영업이익 = 영업수익 − 영업비용, 기타비용은 3분기 연속 증가
const input: InterpretInput = {
  items: [
    item('영업수익', [1900, 1950, 2000, 2040]),
    item('영업비용', [1760, 1810, 1850, 1950]),
    item('영업이익', [140, 140, 150, 90], { yoy: { before: p('2023', 500), after: p('2024', 520) } }),
    item('기타비용', [10, 12, 15, 40]),
  ],
  margin: { revenue: '영업수익', profit: '영업이익' },
  breakdowns: [{ total: '영업이익', parts: [{ item: '영업수익', sign: 1 }, { item: '영업비용', sign: -1 }] }],
}
const calc = calculate(input)

describe('calculate', () => {
  it('값, 증감, 증감률, 이익률, 연속 횟수, 기여도에 ID와 원본 위치를 붙인다', () => {
    const byId = new Map(calc.map((c) => [c.id, c]))
    expect(byId.get('change:영업이익:3Q→4Q')!.value).toBe(-60)
    expect(byId.get('rate:영업이익:3Q→4Q')!.value).toBeCloseTo(-40)
    expect(byId.get('rate:영업이익:2023→2024')!.value).toBeCloseTo(4)
    expect(byId.get('margin:영업이익률:3Q')!.value).toBeCloseTo(7.5)
    expect(byId.get('margin-pp:영업이익률:3Q→4Q')!.value).toBeCloseTo(90 / 20.4 - 7.5)
    expect(byId.get('streak:기타비용:4Q')!.value).toBe(3)
    expect(byId.get('contribution:영업이익/영업비용:3Q→4Q')!.value).toBe(-100)
    expect(byId.get('share:영업이익/영업비용:3Q→4Q')!.value).toBeCloseTo(166.7, 1)
    expect(calc.every((c) => c.sources.length > 0)).toBe(true)
  })

  it('카드와 해석의 근거 ID는 모두 계산 결과에 있고, 문장의 숫자는 모두 근거에서 나온다', () => {
    const cards = findPatterns(input, thresholds)
    const options = Object.values(interpret(cards, input)).flat()
    expect(options.length).toBeGreaterThan(0)
    for (const x of [...cards, ...options]) {
      expect(x.basis!.length).toBeGreaterThan(0)
      expect(missingBasis(x.basis!, calc)).toEqual([])
    }
    for (const c of cards) {
      for (const t of [c.title, ...c.evidence.filter((e) => !e.startsWith('기준:'))]) {
        expect(unmatchedNumbers(t, calc, c.basis)).toEqual([])
      }
    }
    for (const o of options) expect(unmatchedNumbers(o.label, calc, o.basis)).toEqual([])
  })
})

describe('numbersIn', () => {
  it('기간 이름은 숫자로 보지 않고, 연속 횟수와 단위를 구분한다', () => {
    const ns = numbersIn('2024년 3분기 실적: 4Q 1,234 (+5.6%), 이익률 -2.9%p, 3분기 연속 증가', ['4Q'])
    expect(ns.map((n) => [n.raw, n.value, n.unit])).toEqual([
      ['1,234', 1234, ''],
      ['+5.6%', 5.6, '%'],
      ['-2.9%p', -2.9, '%p'],
      ['3분기 연속', 3, 'streak'],
    ])
  })

  it('계산식의 빼기 기호(−)는 부호로 보지 않는다', () => {
    const [a, b] = numbersIn('(4Q 90 − 3Q 150)', ['3Q', '4Q'])
    expect([a!.signed, b!.signed]).toEqual([false, false])
  })

  it('제목의 절 번호와 회계연도 이름(FY24)은 숫자로 보지 않는다', () => {
    expect(numbersIn('## 6. 2025년 1분기 전망')).toEqual([])
    expect(numbersIn('+6% YoY │ FY24 +5% YoY').map((n) => n.raw)).toEqual(['+6%', '+5%'])
  })
})

describe('unmatchedNumbers', () => {
  const card = findPatterns(input, thresholds).find((c) => c.id === 'qoq:영업이익')!

  it('자릿수를 하나라도 틀리거나 부호·단위가 다르면 잡는다', () => {
    expect(unmatchedNumbers(card.title, calc, card.basis)).toEqual([])
    expect(unmatchedNumbers('영업이익 전분기 대비 -40.1%', calc, card.basis)).toHaveLength(1)
    expect(unmatchedNumbers('영업이익 전분기 대비 +40.0%', calc, card.basis)).toHaveLength(1)
    expect(unmatchedNumbers('영업이익 전분기 대비 -40.0%p', calc, card.basis)).toHaveLength(1)
  })

  it('근거 밖의 숫자는 다른 항목에 같은 값이 있어도 잡는다', () => {
    const otherValue = '2,040' // 4Q 영업수익. 계산 결과에는 있지만 이 카드의 근거가 아니다
    expect(unmatchedNumbers(`영업이익 ${otherValue}`, calc)).toEqual([])
    expect(unmatchedNumbers(`영업이익 ${otherValue}`, calc, card.basis)).toHaveLength(1)
  })
})
