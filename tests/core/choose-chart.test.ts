import { describe, expect, it } from 'vitest'
import { BOX_MIN_POINTS, chooseChart, PIE_MAX_SLICES, type ChartInput } from '../../src/core/choose-chart'
import type { ChartPoint } from '../../src/shared/charts'

/** 합성 값. 셀 주소는 순서대로 붙인다 */
let cell = 0
const p = (label: string, value: number): ChartPoint => ({
  label,
  value,
  sources: [{ file: 'numbers', at: `손익!B${++cell}`, text: value.toLocaleString('en-US') }],
})
const quarters = (values: number[], year = '24') => values.map((v, i) => p(`${year}.${i + 1}Q`, v))

const kindOf = (input: ChartInput) => chooseChart(input).kind

describe('chooseChart', () => {
  it('전분기·전년 동기 급변과 변동 없음은 막대 2개로 비교한다', () => {
    for (const pattern of ['qoq', 'yoy', 'flat'] as const) {
      const spec = chooseChart({ pattern, item: '영업이익', unit: '백만원', before: p('3Q', 37_700), after: p('4Q', 23_300) })
      expect(spec.kind).toBe('bar-compare')
      expect(spec.series[0]!.points.map((x) => x.value)).toEqual([37_700, 23_300])
    }
  })

  it('연속 증가·감소는 꺾은선, 부호 전환은 0선 막대로 그린다', () => {
    expect(kindOf({ pattern: 'streak', item: '매출', unit: '백만원', points: quarters([500, 510, 520, 530]) })).toBe('line')
    expect(kindOf({ pattern: 'sign-flip', item: '당기순이익', unit: '백만원', points: quarters([120, -40]) })).toBe('bar-zero')
  })

  it('이익률 변화는 매출 막대(위 칸)와 이익률 꺾은선(아래 칸)으로 나눠 그린다 — 이중 축을 쓰지 않는다', () => {
    const spec = chooseChart({ pattern: 'margin', unit: '백만원', revenue: quarters([520_100, 529_500]), margin: quarters([7.2, 4.4]) })
    expect(spec.kind).toBe('bar-line')
    expect(spec.series.map((s) => [s.unit, s.panel])).toEqual([
      ['백만원', 'top'],
      ['%', 'bottom'],
    ])
  })

  it('기여도는 시작값, 부문별 증감, 끝값 순서의 폭포 그래프다', () => {
    const spec = chooseChart({
      pattern: 'contribution',
      item: '영업이익',
      unit: '백만원',
      start: p('3Q', 37_700),
      parts: [p('A 부문', -11_500), p('B 부문', -2_900)],
      end: p('4Q', 23_300),
    })
    expect(spec.kind).toBe('waterfall')
    expect(spec.series[0]!.points.map((x) => x.label)).toEqual(['3Q', 'A 부문', 'B 부문', '4Q'])
  })

  describe('구성비', () => {
    const share = (parts: number[], total = parts.reduce((a, b) => a + b, 0)) =>
      kindOf({
        pattern: 'share',
        item: '매출',
        unit: '백만원',
        total: p('합계', total),
        parts: parts.map((v, i) => p(`부문${i + 1}`, v)),
      })

    it(`${PIE_MAX_SLICES}조각 이하이고 음수가 없고 합이 전체와 같으면 원그래프다`, () => {
      expect(share([50, 30, 20])).toBe('pie')
      expect(share(Array(PIE_MAX_SLICES).fill(10))).toBe('pie')
    })

    it(`${PIE_MAX_SLICES + 1}조각이면 100% 누적 막대로 바꾼다`, () => {
      expect(share(Array(PIE_MAX_SLICES + 1).fill(10))).toBe('stacked-100')
    })

    it('조각의 합이 전체와 다르면(빠진 부문) 100% 누적 막대로 바꾼다', () => {
      expect(share([50, 30], 100)).toBe('stacked-100')
    })

    it('반올림 차이(0.5% 이내)는 같은 것으로 본다', () => {
      expect(share([50, 30, 20], 100.4)).toBe('pie')
    })

    it('음수 조각이 있으면 원도 누적 막대도 아닌 막대로 그린다', () => {
      expect(share([60, 50, -10])).toBe('bar')
    })
  })

  it('계절성은 올해와 작년을 같은 분기끼리 겹쳐 그린다', () => {
    const spec = chooseChart({
      pattern: 'season',
      item: '매출',
      unit: '백만원',
      thisYear: quarters([10, 12, 11, 15]),
      lastYear: quarters([9, 11, 10, 14], '23'),
    })
    expect(spec.kind).toBe('season-lines')
    expect(spec.series.map((s) => s.name)).toEqual(['올해', '작년'])
  })

  it(`분포는 값이 ${BOX_MIN_POINTS}개 이상일 때만 박스플롯이고, 아니면 막대다`, () => {
    const dist = (n: number) =>
      kindOf({ pattern: 'distribution', item: '지점 매출', unit: '백만원', points: Array.from({ length: n }, (_, i) => p(`지점${i}`, i)) })
    expect(dist(BOX_MIN_POINTS)).toBe('box')
    expect(dist(BOX_MIN_POINTS - 1)).toBe('bar')
  })

  it('어떤 그래프든 모든 점이 원본 위치를 그대로 가진다', () => {
    const inputs: ChartInput[] = [
      { pattern: 'qoq', item: '영업이익', unit: '백만원', before: p('3Q', 1), after: p('4Q', 2) },
      { pattern: 'margin', unit: '백만원', revenue: quarters([1, 2]), margin: quarters([3, 4]) },
      { pattern: 'contribution', item: '영업이익', unit: '백만원', start: p('3Q', 5), parts: [p('A', -1)], end: p('4Q', 4) },
      { pattern: 'share', item: '매출', unit: '백만원', total: p('합계', 3), parts: [p('A', 1), p('B', 2)] },
    ]
    for (const input of inputs) {
      for (const point of chooseChart(input).series.flatMap((s) => s.points)) {
        expect(point.sources[0]!.at).toMatch(/^손익!B\d+$/)
      }
    }
  })
})
