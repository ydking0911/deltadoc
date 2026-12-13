import { describe, expect, it } from 'vitest'
import { viewMarkdown, viewOptions } from '../../src/core/view-options'
import type { ChartPoint } from '../../src/shared/charts'
import type { Card } from '../../src/shared/choices'

const pts = (vals: number[]): ChartPoint[] => vals.map((value, i) => ({ label: `${i + 1}Q`, value, sources: [{ file: 'numbers', at: `S!B${i}`, text: String(value) }] }))
const card: Card = { id: 'qoq:매출', agent: 'calc', title: '매출', evidence: [], chart: { kind: 'bar-compare', title: '매출', series: [] } }
const input = {
  period: '분기' as const,
  items: [
    { item: '매출', unit: '십억원', periods: pts([10, 12, 14, 16, 18, 20]) },
    { item: '플랫폼', unit: '십억원', periods: pts([6, 7, 8, 9, 10, 11]) },
    { item: '콘텐츠', unit: '십억원', periods: pts([4, 5, 6, 7, 8, 9]) },
  ],
  breakdowns: [{ total: '매출', parts: [{ item: '플랫폼', sign: 1 as const }, { item: '콘텐츠', sign: 1 as const }] }],
}

describe('viewOptions', () => {
  it('카드 그래프, 최근 추이, 구성, 표, 문장만 순서로 낸다', () => {
    const out = viewOptions([card], input)
    expect(out.map((o) => o.id)).toEqual(['chart:qoq:매출', 'trend:매출', 'share:매출', 'table', 'table:qoq', 'text'])
    expect(out[1]!.chart!.series[0]!.points.map((p) => p.label)).toEqual(['2Q', '3Q', '4Q', '5Q', '6Q'])
    expect(out[2]!.chart!.kind).toBe('pie')
    expect(out[3]!.table).toEqual([['항목', '2Q', '3Q', '4Q', '5Q', '6Q'], ['매출 (십억원)', '12', '14', '16', '18', '20']])
    expect(out[4]!.table).toEqual([['항목', '5Q', '6Q', '증감', '증감률'], ['매출 (십억원)', '18', '20', '+2', '+11.1%']])
    expect(out[5]).toEqual({ id: 'text', label: '그래프·표 없이 문장만' })
  })
})

describe('viewMarkdown', () => {
  it('표는 마크다운 표로, 그래프는 값만 담은 chart 블록으로, 문장만은 null', () => {
    const [chart, , , table, , text] = viewOptions([card], input)
    expect(viewMarkdown(table!)).toBe('| 항목 | 2Q | 3Q | 4Q | 5Q | 6Q |\n| --- | --- | --- | --- | --- | --- |\n| 매출 (십억원) | 12 | 14 | 16 | 18 | 20 |')
    expect(viewMarkdown(text!)).toBeNull()
    expect(viewMarkdown(chart!)).toBe('```chart\n{"kind":"bar-compare","title":"매출","series":[]}\n```')
  })
})
