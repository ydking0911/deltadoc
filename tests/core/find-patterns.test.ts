import { describe, expect, it } from 'vitest'
import { findPatterns, rate, streak, type ItemSeries } from '../../src/core/find-patterns'
import type { ChartPoint } from '../../src/shared/charts'
import { thresholds } from '../config'

/** 합성 값. 셀 주소는 순서대로 붙인다 */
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
const ids = (items: ItemSeries[], margin?: { revenue: string; profit: string }) =>
  findPatterns({ items, margin }, thresholds).map((c) => c.id)

describe('findPatterns', () => {
  it('전분기 대비 증감률이 기준 이상이면 급변, 미만이면 내지 않는다', () => {
    expect(ids([item('매출', [100, 110])])).toEqual(['qoq:매출']) // 정확히 10%
    expect(ids([item('매출', [100, 90])])).toEqual(['qoq:매출'])
    expect(ids([item('매출', [100, 109.9])])).toEqual([])
  })

  it('지난 보고서에 없는 항목은 기준 미만이어도 전분기 대비 카드를 낸다', () => {
    const cards = findPatterns({ items: [item('매출', [100, 105])], fresh: ['매출'] }, thresholds)
    expect(cards.map((c) => [c.id, c.evidence.at(-1)])).toEqual([['qoq:매출', '기준: 지난 보고서에 없는 항목']])
  })

  it('증감률이 1% 미만이면 변동 없음', () => {
    expect(ids([item('영업비용', [1000, 1009])])).toEqual(['flat:영업비용'])
    expect(ids([item('영업비용', [1000, 1010])])).toEqual([])
  })

  it('이익 항목의 흑자↔적자는 부호 전환이고, 부호가 바뀐 증감률은 내지 않는다', () => {
    const cards = findPatterns({ items: [item('순이익', [50, -30], { profit: true })] }, thresholds)
    expect(cards.map((c) => c.id)).toEqual(['sign-flip:순이익'])
    expect(cards[0]!.title).toBe('순이익 2Q 적자 전환')
    expect(cards[0]!.chart.kind).toBe('bar-zero')
    expect(ids([item('순이익', [-30, 50], { profit: true })])).toEqual(['sign-flip:순이익'])
    expect(ids([item('기타손익', [50, -30])])).toEqual([]) // 이익 항목이 아니면 부호 전환을 보지 않는다
  })

  it('이익 항목이 두 번 다 적자면 적자 축소·확대로 적는다', () => {
    const [shrink] = findPatterns({ items: [item('순이익', [-100, -10], { profit: true })] }, thresholds)
    expect(shrink!.title).toBe('순이익 전분기 대비 적자 축소 90.0%')
    const [grow] = findPatterns({ items: [item('순이익', [-100, -150], { profit: true })] }, thresholds)
    expect(grow!.title).toBe('순이익 전분기 대비 적자 확대 50.0%')
  })

  it('이전 값이 0이면 증감률을 내지 않는다', () => {
    expect(rate(0, 100)).toBeNull()
    expect(ids([item('매출', [0, 100])])).toEqual([])
  })

  it('같은 방향 변화가 3번 이상이면 연속 증가·감소', () => {
    expect(streak(item('x', [1, 2, 3, 4]).periods)).toBe(3)
    expect(streak(item('x', [5, 1, 2, 3]).periods)).toBe(2)
    expect(streak(item('x', [4, 3, 2, 1]).periods)).toBe(-3)
    expect(streak(item('x', [1, 2, 2]).periods)).toBe(0)
    const cards = findPatterns({ items: [item('기타비용', [100, 104, 108, 112])] }, thresholds)
    expect(cards.map((c) => c.title)).toContain('기타비용 3분기 연속 증가')
    expect(ids([item('기타비용', [200, 100, 104, 108])])).not.toContain('streak:기타비용')
  })

  it('전년 비교가 있으면 전년 대비 급변을 본다', () => {
    const s = item('영업이익', [100, 101], { yoy: { before: p('2023', 100), after: p('2024', 120) } })
    const cards = findPatterns({ items: [s] }, thresholds)
    expect(cards.map((c) => c.id)).toContain('yoy:영업이익')
    expect(cards.find((c) => c.id === 'yoy:영업이익')!.title).toBe('영업이익 전년 대비 +20.0%')
  })

  it('이익률이 1%p 이상 바뀌면 이익률 변화. 점마다 두 셀을 근거로 단다', () => {
    const items = [item('영업수익', [1000, 1000]), item('영업이익', [73, 44])]
    const cards = findPatterns({ items, margin: { revenue: '영업수익', profit: '영업이익' } }, thresholds)
    const m = cards.find((c) => c.id === 'margin:영업이익')!
    expect(m.title).toBe('영업이익률 7.3% → 4.4%')
    expect(m.chart.kind).toBe('bar-line')
    const marginSeries = m.chart.series.find((s) => s.panel === 'bottom')!
    expect(marginSeries.points.every((pt) => pt.sources.length === 2)).toBe(true)
    expect(ids([item('영업수익', [1000, 1000]), item('영업이익', [73, 64])], { revenue: '영업수익', profit: '영업이익' })).not.toContain('margin:영업이익')
  })

  it('기준을 크게 넘은 순으로 낸다. 부호 전환은 맨 앞, 변동 없음은 맨 뒤', () => {
    const order = ids([
      item('비용', [1000, 1005]), // 변동 없음
      item('매출', [100, 115]), // 1.5배
      item('영업이익', [100, 60]), // 4배
      item('순이익', [10, -5], { profit: true }), // 부호 전환
    ])
    expect(order).toEqual(['sign-flip:순이익', 'qoq:영업이익', 'qoq:매출', 'flat:비용'])
  })

  it('기준값을 바꿀 수 있다', () => {
    const cards = findPatterns({ items: [item('매출', [100, 105])] }, { ...thresholds, jumpPct: 5 })
    expect(cards.map((c) => c.id)).toEqual(['qoq:매출'])
  })

  it('카드에 계산식과 기준, 원본 위치가 붙는다', () => {
    const [card] = findPatterns({ items: [item('영업이익', [137_700, 85_100])] }, thresholds)
    expect(card!.evidence).toEqual(['(2Q 85,100 − 1Q 137,700) ÷ 137,700 = -38.2%', '기준: 절댓값 10% 이상'])
    expect(card!.chart.series[0]!.points.every((pt) => pt.sources.length > 0)).toBe(true)
  })
})
