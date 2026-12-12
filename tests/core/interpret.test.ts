import { describe, expect, it } from 'vitest'
import { findPatterns, type ItemSeries } from '../../src/core/find-patterns'
import { interpret, MAX_CODE_INTERPRETATIONS, type InterpretInput } from '../../src/core/interpret'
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
const run = (input: InterpretInput) => interpret(findPatterns(input, thresholds), input)

// 영업이익 = 영업수익 − 영업비용. 1Q → 2Q: 수익 +40, 비용 +100 → 이익 −60
const pl = (): InterpretInput => ({
  items: [item('영업수익', [2000, 2040]), item('영업비용', [1850, 1950]), item('영업이익', [150, 90])],
  margin: { revenue: '영업수익', profit: '영업이익' },
  breakdowns: [{ total: '영업이익', parts: [{ item: '영업수익', sign: 1 }, { item: '영업비용', sign: -1 }] }],
})

describe('interpret', () => {
  it('기여도: 같은 방향 중 가장 큰 요인과 반대 방향 상쇄 요인을 적는다', () => {
    const op = run(pl())['qoq:영업이익']!
    const c = op.find((o) => o.id === 'qoq:영업이익/contribution')!
    expect(c.label).toBe('영업이익 -60 중 가장 큰 요인은 영업비용 증가(-100)입니다. 영업수익 증가(+40)가 일부를 상쇄했습니다.')
    expect(c.chart!.kind).toBe('waterfall')
    expect(c.chart!.series[0]!.points.map((x) => x.value)).toEqual([150, 40, -100, 90])
  })

  it('기여도: 상쇄가 없으면 전체 변화 중 몫을 적는다', () => {
    const input: InterpretInput = {
      items: [item('부문A', [100, 20]), item('부문B', [100, 80]), item('합계', [200, 100])],
      breakdowns: [{ total: '합계', parts: [{ item: '부문A', sign: 1 }, { item: '부문B', sign: 1 }] }],
    }
    const [c] = run(input)['qoq:합계']!
    expect(c!.label).toBe('합계 -100 중 가장 큰 요인은 부문A 감소(-80)로, 전체 변화의 80%입니다.')
  })

  it('기여도: 하위 항목 합이 합계 변화와 다르면 내지 않는다', () => {
    const input: InterpretInput = {
      items: [item('부문A', [100, 20]), item('부문B', [100, 80]), item('합계', [200, 150])],
      breakdowns: [{ total: '합계', parts: [{ item: '부문A', sign: 1 }, { item: '부문B', sign: 1 }] }],
    }
    expect(run(input)['qoq:합계']).toBeUndefined()
  })

  it('이익률 분해: 비용 증감률이 수익보다 높아 이익률이 낮아졌다', () => {
    const m = run(pl())['margin:영업이익']!
    expect(m[0]!.id).toBe('margin:영업이익/margin-split') // 이익률 카드에서는 분해가 먼저
    expect(m[0]!.label).toBe('영업수익 +2.0%, 영업비용 +5.4%로 비용 증감률이 수익 증감률보다 높아 이익률이 7.5%에서 4.4%로 낮아졌습니다.')
    expect(m[0]!.chart!.series[0]!.points.every((x) => x.sources.length === 2)).toBe(true)
  })

  it('이익률 분해: 이익 항목이 수익 − 비용과 맞지 않아 방향이 어긋나면 내지 않는다', () => {
    const input = pl()
    input.items[2] = item('영업이익', [100, 200]) // 수익·비용으로는 이익률이 떨어져야 하는데 오른다
    const all = run(input)
    expect(Object.values(all).flat().some((o) => o.id.endsWith('/margin-split'))).toBe(false)
  })

  it('계절성: 지난해 같은 분기의 방향과 비교한다', () => {
    const ly = [p('23.1Q', 50), p('23.2Q', 40)]
    const same = run({ items: [item('매출', [100, 80], { lastYear: ly })] })['qoq:매출']!
    expect(same[0]!.label).toBe('2Q 감소는 지난해와 같은 흐름입니다. 지난해 같은 분기(23.1Q → 23.2Q)는 -20.0%였습니다.')
    expect(same[0]!.chart!.kind).toBe('season-lines')
    const diff = run({ items: [item('매출', [100, 120], { lastYear: ly })] })['qoq:매출']!
    expect(diff[0]!.label).toContain('지난해와 다른 흐름입니다')
  })

  it('해석이 없으면 카드를 비우고, 많아도 카드마다 2개까지만 낸다', () => {
    expect(run({ items: [item('매출', [100, 120])] })).toEqual({})
    for (const options of Object.values(run(pl()))) expect(options.length).toBeLessThanOrEqual(MAX_CODE_INTERPRETATIONS)
  })

  it('모든 해석과 그래프 점에 원본 위치가 붙는다', () => {
    for (const o of Object.values(run(pl())).flat()) {
      expect(o.sources!.length).toBeGreaterThan(0)
      expect(o.chart!.series.every((s) => s.points.every((x) => x.sources.length > 0))).toBe(true)
    }
  })
})
