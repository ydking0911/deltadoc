import { expect, it } from 'vitest'
import { chooseChart } from '../../src/core/choose-chart'
import { sourcesAt, toEChartsOption } from '../../src/renderer/charts/to-echarts'
import type { ChartPoint } from '../../src/shared/charts'

const p = (label: string, value: number, ...cells: string[]): ChartPoint => ({
  label,
  value,
  sources: cells.map((at) => ({ file: 'numbers' as const, at, text: String(value) })),
})

it('이익률 그래프는 두 칸으로 나뉘고, 칸마다 축이 하나다 (이중 축 없음)', () => {
  const spec = chooseChart({ pattern: 'margin', unit: '백만원', revenue: [p('3Q', 100, 'H6'), p('4Q', 110, 'I6')], margin: [p('3Q', 7.3, 'H8', 'H6'), p('4Q', 4.4, 'I8', 'I6')] })
  const option = toEChartsOption(spec) as { grid: unknown[]; yAxis: { gridIndex: number }[] }
  expect(option.grid).toHaveLength(2)
  expect(option.yAxis.map((a) => a.gridIndex)).toEqual([0, 1])
})

it('폭포 그래프는 받침 막대 위에 증감의 크기를 쌓고, 감소는 받침을 낮춘다', () => {
  const spec = chooseChart({ pattern: 'contribution', item: '영업이익', unit: '백만원', start: p('3Q', 100, 'H8'), parts: [p('수익', 20, 'H6', 'I6'), p('비용', -50, 'H7', 'I7')], end: p('4Q', 70, 'I8') })
  const [base, shown] = (toEChartsOption(spec) as { series: { data: (number | { value: number })[] }[] }).series
  expect(base!.data).toEqual([0, 100, 70, 0])
  expect(shown!.data.map((d) => (typeof d === 'number' ? d : d.value))).toEqual([100, 20, 50, 70])
})

it('누른 칸의 원본 위치를 되찾는다. 계산한 값은 계산에 쓴 셀 모두를 돌려준다', () => {
  const spec = chooseChart({ pattern: 'margin', unit: '백만원', revenue: [p('4Q', 110, 'I6')], margin: [p('4Q', 4.4, 'I8', 'I6')] })
  expect(sourcesAt(spec, [1, 0]).map((s) => s.at)).toEqual(['I8', 'I6'])
  expect(sourcesAt(spec, undefined)).toEqual([])
})
