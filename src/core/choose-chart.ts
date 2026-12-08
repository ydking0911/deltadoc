// 패턴 → 그래프 규칙 (기획서 v0.2 5.3절). LLM 없이 데이터 모양으로 정한다.
// 원그래프와 박스플롯은 조건이 맞을 때만 쓴다. 조건이 안 맞으면 오해를 만든다.
import type { ChartPoint, ChartSeries, ChartSpec } from '../shared/charts'

export const PIE_MAX_SLICES = 5
export const PIE_SUM_TOLERANCE = 0.005 // 조각 합과 전체의 차이 0.5%까지는 반올림으로 본다
export const BOX_MIN_POINTS = 10

interface Item {
  item: string
  unit: string
}

export type ChartInput =
  | (Item & { pattern: 'qoq' | 'yoy' | 'flat'; before: ChartPoint; after: ChartPoint })
  | (Item & { pattern: 'streak' | 'sign-flip'; points: ChartPoint[] })
  | { pattern: 'margin'; unit: string; revenue: ChartPoint[]; margin: ChartPoint[] } // unit은 매출의 단위
  | (Item & { pattern: 'contribution'; start: ChartPoint; parts: ChartPoint[]; end: ChartPoint })
  | (Item & { pattern: 'share'; total: ChartPoint; parts: ChartPoint[] })
  | (Item & { pattern: 'season'; thisYear: ChartPoint[]; lastYear: ChartPoint[] })
  | (Item & { pattern: 'distribution'; points: ChartPoint[] })

export function chooseChart(input: ChartInput): ChartSpec {
  switch (input.pattern) {
    case 'qoq':
    case 'yoy':
    case 'flat':
      return one('bar-compare', input, [input.before, input.after])
    case 'streak':
      return one('line', input, input.points)
    case 'sign-flip':
      return one('bar-zero', input, input.points)
    case 'margin':
      return {
        kind: 'bar-line',
        title: '매출과 영업이익률',
        series: [
          { name: '매출', unit: input.unit, points: input.revenue, panel: 'top' },
          { name: '영업이익률', unit: '%', points: input.margin, panel: 'bottom' },
        ],
      }
    case 'contribution':
      return one('waterfall', input, [input.start, ...input.parts, input.end])
    case 'share':
      return one(shareKind(input.total, input.parts), input, input.parts)
    case 'season':
      return {
        kind: 'season-lines',
        title: input.item,
        series: [series('올해', input, input.thisYear), series('작년', input, input.lastYear)],
      }
    case 'distribution':
      return one(input.points.length >= BOX_MIN_POINTS ? 'box' : 'bar', input, input.points)
  }
}

function shareKind(total: ChartPoint, parts: ChartPoint[]): ChartSpec['kind'] {
  if (parts.some((x) => x.value < 0)) return 'bar'
  const sum = parts.reduce((a, x) => a + x.value, 0)
  const whole = Math.abs(sum - total.value) <= Math.abs(total.value) * PIE_SUM_TOLERANCE
  return whole && parts.length <= PIE_MAX_SLICES ? 'pie' : 'stacked-100'
}

function one(kind: ChartSpec['kind'], input: Item, points: ChartPoint[]): ChartSpec {
  return { kind, title: input.item, series: [series(input.item, input, points)] }
}

function series(name: string, input: Item, points: ChartPoint[]): ChartSeries {
  return { name, unit: input.unit, points }
}
