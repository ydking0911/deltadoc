// ChartSpec → ECharts 설정. 색과 선 굵기는 dataviz 기준을 따른다 (밝은 화면 COLORS, 어두운 화면 DARK):
// 막대 24px 이하·끝 4px 둥글게, 선 2px, 점 8px + 2px 흰 테두리, 실선 머리카락 격자, 글자는 글자 색.
// 축 하나에 두 척도를 겹치지 않는다. 이익률(bar-line)은 위·아래 두 칸으로 나눈다.
import type { EChartsOption } from 'echarts'
import type { ChartPoint, ChartSpec } from '../../shared/charts'
import type { SourceRef } from '../../shared/sources'

export const COLORS = {
  categorical: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  up: '#257de0',
  down: '#ec4647', // 감소·적자 (파랑↔빨강 대비)
  total: '#1757ac', // 폭포의 시작·끝
  ink: '#191919',
  ink2: '#666666',
  grid: '#e7e7e7',
  axis: '#c2c2c2',
  surface: '#ffffff',
  boxFill: '#cce3fd',
  tooltip: {} as Record<string, unknown>,
}
export type Palette = typeof COLORS

/** 어두운 화면(앱)용. 바탕이 어두워 색을 한 단계 밝게 쓴다. 글자·격자·바탕은 theme.css 토큰과 같은 값이다 */
export const DARK: Palette = {
  // 파랑은 따뜻한 회색 바탕에서 튀지 않게 채도를 낮췄다 (--accent 와 같은 계열)
  categorical: ['#5b93c9', '#ff8a4c', '#2dd4a7', '#f5b942', '#f28db8', '#4ade80', '#6ad0e6', '#ff6b6b'],
  up: '#5b93c9',
  down: '#ff6b6b',
  total: '#9c9a92', // 폭포의 시작·끝. 푸른 기 없는 회색
  ink: '#f1efe8', // --text-1
  ink2: '#b4b2a9', // --text-2
  grid: '#3a3a37', // --surface-2
  axis: '#55554f',
  surface: '#2f2f2d', // --surface-1
  boxFill: 'rgba(91, 147, 201, 0.24)',
  tooltip: { backgroundColor: '#3a3a37', borderColor: '#454542', borderRadius: 12, textStyle: { color: '#f1efe8', fontSize: 12 } },
}

/** 클릭한 칸의 원본 위치를 되찾기 위한 표시. [계열, 점]. 박스플롯은 상자 하나가 모든 점이다 */
type Ref = [number, number]
interface Item {
  value: number | number[]
  name?: string
  ref: Ref
  itemStyle?: Record<string, unknown>
}

export function sourcesAt(spec: ChartSpec, ref: Ref | undefined): SourceRef[] {
  if (spec.kind === 'box') return spec.series.flatMap((s) => s.points.flatMap((p) => p.sources))
  if (!ref) return []
  return spec.series[ref[0]]?.points[ref[1]]?.sources ?? []
}

export function formatValue(value: number, unit: string): string {
  if (unit === '%') return `${value.toFixed(1)}%`
  return `${value.toLocaleString('ko-KR')} ${unit}`
}

const compact = new Intl.NumberFormat('ko-KR', { notation: 'compact', maximumFractionDigits: 1 })
const short = (v: number, unit: string) => (unit === '%' ? `${v.toFixed(1)}%` : compact.format(v))
const barStyle = (value: number, color: string) => ({
  color,
  borderRadius: value < 0 ? [0, 0, 4, 4] : [4, 4, 0, 0], // 기준선 쪽은 각지게, 끝은 둥글게
})
const items = (points: ChartPoint[], s: number, style?: (p: ChartPoint) => Record<string, unknown>): Item[] =>
  points.map((p, i) => ({ value: p.value, name: p.label, ref: [s, i], ...(style ? { itemStyle: style(p) } : {}) }))

/** c: 색 묶음. 기본은 밝은 화면용이다 */
export function toEChartsOption(spec: ChartSpec, c: Palette = COLORS): EChartsOption {
  const option = build(spec, c)
  return option.tooltip ? { ...option, tooltip: { ...c.tooltip, ...(option.tooltip as object) } } : option
}

function build(spec: ChartSpec, c: Palette): EChartsOption {
const text = { color: c.ink2, fontSize: 11, fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif' }
const categoryAxis = (labels: string[], gridIndex = 0, show = true) => ({
  type: 'category' as const,
  gridIndex,
  data: labels,
  axisLine: { lineStyle: { color: c.axis } },
  axisTick: { show: false },
  // 이름을 건너뛰지 않고 모두 보인다. 긴 이름은 마지막 띄어쓰기에서 줄을 바꾼다 (영업비용\n증가)
  axisLabel: { ...text, show, interval: 0, formatter: (v: string) => (v.length > 6 ? v.replace(/ (?=\S+$)/, '\n') : v) },
})
const valueAxis = (unit: string, gridIndex = 0, splitNumber?: number) => ({
  type: 'value' as const,
  gridIndex,
  splitNumber,
  axisLabel: { ...text, formatter: (v: number) => (unit === '%' ? `${v}%` : compact.format(v)) },
  splitLine: { lineStyle: { color: c.grid, width: 1, type: 'solid' as const } },
})
const lineSeries = (name: string, data: Item[], color: string, extra: Record<string, unknown> = {}) => ({
  type: 'line' as const,
  name,
  data,
  lineStyle: { width: 2, color, cap: 'round' as const, join: 'round' as const },
  itemStyle: { color, borderColor: c.surface, borderWidth: 2 },
  symbol: 'circle',
  symbolSize: 8,
  ...extra,
})
  const base: EChartsOption = {
    animationDuration: 600,
    textStyle: text,
    grid: { left: 8, right: 16, top: 24, bottom: 8, containLabel: true },
  }
  const [first] = spec.series
  if (!first) return base
  const unit = first.unit
  const labels = first.points.map((p) => p.label)
  const tooltip = (trigger: 'item' | 'axis') => ({
    trigger,
    ...(trigger === 'axis' ? { axisPointer: { type: 'line' as const, lineStyle: { color: c.axis } } } : {}),
    valueFormatter: (v: unknown) => (typeof v === 'number' ? formatValue(v, unit) : String(v)),
  })

  switch (spec.kind) {
    case 'bar-compare':
    case 'bar':
    case 'bar-zero':
      return {
        ...base,
        tooltip: tooltip('item'),
        xAxis: categoryAxis(labels),
        yAxis: valueAxis(unit),
        series: [
          {
            type: 'bar',
            name: first.name,
            barMaxWidth: 24,
            data: items(first.points, 0, (p) => barStyle(p.value, p.value < 0 ? c.down : c.up)),
            // 막대 2개 비교는 두 값을 직접 적고, 그 밖에는 마지막 값만 적는다
            label: {
              show: true,
              position: 'top',
              ...text,
              color: c.ink,
              formatter: (p: { dataIndex: number; value: unknown }) =>
                spec.kind === 'bar-compare' || p.dataIndex === labels.length - 1 ? short(Number(p.value), unit) : '',
            },
          },
        ],
      }

    case 'line':
    case 'season-lines':
      return {
        ...base,
        tooltip: tooltip('axis'),
        ...(spec.series.length > 1
          ? { legend: { top: 0, right: 0, textStyle: text, icon: 'roundRect', itemWidth: 12, itemHeight: 2 } }
          : {}),
        xAxis: categoryAxis(labels),
        yAxis: valueAxis(unit),
        series: spec.series.map((s, si) =>
          lineSeries(s.name, items(s.points, si), c.categorical[si]!, {
            endLabel: { show: true, ...text, color: c.ink, formatter: (p: { value: unknown }) => compact.format(Number(p.value)) },
          }),
        ),
      }

    case 'bar-line': {
      const top = spec.series.findIndex((s) => s.panel === 'top')
      const bottom = spec.series.findIndex((s) => s.panel === 'bottom')
      const [t, b] = [spec.series[top]!, spec.series[bottom]!]
      return {
        ...base,
        tooltip: tooltip('item'),
        grid: [
          { left: 8, right: 16, top: 22, height: '32%', containLabel: true },
          { left: 8, right: 16, bottom: 8, height: '32%', containLabel: true },
        ],
        // 칸 제목. 축 이름 대신 칸 위에 따로 둔다
        title: [
          { text: `${t.name} (${t.unit})`, left: 0, top: 0, textStyle: { ...text, fontWeight: 400 } },
          { text: `${b.name} (%)`, left: 0, top: '50%', textStyle: { ...text, fontWeight: 400 } },
        ],
        xAxis: [categoryAxis(labels, 0, false), categoryAxis(labels, 1)],
        yAxis: [valueAxis(t.unit, 0, 3), { ...valueAxis(b.unit, 1, 3), scale: true }],
        series: [
          {
            type: 'bar',
            name: t.name,
            xAxisIndex: 0,
            yAxisIndex: 0,
            barMaxWidth: 24,
            data: items(t.points, top, (p) => barStyle(p.value, c.up)),
            tooltip: { valueFormatter: (v: unknown) => formatValue(Number(v), t.unit) },
          },
          lineSeries(b.name, items(b.points, bottom), c.categorical[1]!, {
            xAxisIndex: 1,
            yAxisIndex: 1,
            tooltip: { valueFormatter: (v: unknown) => formatValue(Number(v), '%') },
            endLabel: { show: true, ...text, color: c.ink, formatter: (p: { value: unknown }) => `${Number(p.value).toFixed(1)}%` },
          }),
        ],
      }
    }

    case 'waterfall': {
      // 시작값 → 증감들 → 끝값. 투명한 받침 막대 위에 증감 막대를 쌓는다
      const pts = first.points
      const last = pts.length - 1
      let running = 0
      const baseData: number[] = []
      const shown: Item[] = []
      pts.forEach((p, i) => {
        const total = i === 0 || i === last
        if (total) {
          baseData.push(0)
          running = p.value
        } else {
          baseData.push(p.value < 0 ? running + p.value : running)
          running += p.value
        }
        const color = total ? c.total : p.value < 0 ? c.down : c.up
        shown.push({ value: Math.abs(p.value), name: p.label, ref: [0, i], itemStyle: { color, borderRadius: 4 } })
      })
      return {
        ...base,
        tooltip: {
          trigger: 'item',
          formatter: (p: unknown) => {
            const { dataIndex } = p as { dataIndex: number }
            const pt = pts[dataIndex]!
            const signed = dataIndex === 0 || dataIndex === last ? '' : pt.value > 0 ? '+' : ''
            return `${pt.label}<br/><b>${signed}${formatValue(pt.value, unit)}</b>`
          },
        },
        xAxis: categoryAxis(pts.map((p) => p.label)),
        yAxis: valueAxis(unit),
        series: [
          { type: 'bar', stack: 'w', silent: true, data: baseData, itemStyle: { color: 'transparent' }, tooltip: { show: false } },
          {
            type: 'bar',
            stack: 'w',
            name: first.name,
            barMaxWidth: 24,
            data: shown,
            label: {
              show: true,
              position: 'top',
              ...text,
              color: c.ink,
              formatter: (p: { dataIndex: number }) => {
                const v = pts[p.dataIndex]!.value
                const totalBar = p.dataIndex === 0 || p.dataIndex === last
                return `${!totalBar && v > 0 ? '+' : ''}${compact.format(v)}`
              },
            },
          },
        ],
      }
    }

    case 'pie':
      return {
        ...base,
        tooltip: { trigger: 'item', formatter: '{b}<br/><b>{d}%</b>' },
        series: [
          {
            type: 'pie',
            radius: ['0%', '48%'], // 좁은 옆 칸에서도 바깥 이름표가 잘리지 않게
            center: ['50%', '54%'],
            percentPrecision: 1,
            itemStyle: { borderColor: c.surface, borderWidth: 2 },
            label: { ...text, color: c.ink, formatter: '{b}\n{d}%', overflow: 'none' }, // 이름과 비율을 직접 적는다
            labelLine: { lineStyle: { color: c.axis } },
            data: first.points.map((p, i) => ({
              value: p.value,
              name: p.label,
              ref: [0, i] as Ref,
              itemStyle: { color: c.categorical[i] },
            })),
          },
        ],
      }

    case 'stacked-100': {
      const sum = first.points.reduce((a, p) => a + p.value, 0)
      return {
        ...base,
        tooltip: { trigger: 'item', valueFormatter: (v: unknown) => `${Number(v).toFixed(1)}%` },
        legend: { top: 0, left: 0, textStyle: text, itemWidth: 10, itemHeight: 10 },
        grid: { left: 8, right: 16, top: 32, bottom: 8, containLabel: true },
        xAxis: { type: 'value', max: 100, axisLabel: { ...text, formatter: '{value}%' }, splitLine: { show: false } },
        yAxis: { type: 'category', data: [spec.title], show: false },
        series: first.points.map((p, i) => ({
          type: 'bar' as const,
          stack: 'share',
          name: p.label,
          barMaxWidth: 28,
          itemStyle: { color: c.categorical[i], borderColor: c.surface, borderWidth: 2 },
          data: [{ value: (p.value / sum) * 100, ref: [0, i] as Ref }],
        })),
      }
    }

    case 'box': {
      const v = first.points.map((p) => p.value).sort((a, b) => a - b)
      const q = (f: number) => {
        const i = (v.length - 1) * f
        return v[Math.floor(i)]! + (v[Math.ceil(i)]! - v[Math.floor(i)]!) * (i - Math.floor(i))
      }
      return {
        ...base,
        tooltip: { trigger: 'item' },
        xAxis: categoryAxis([first.name]),
        yAxis: valueAxis(unit),
        series: [
          {
            type: 'boxplot',
            itemStyle: { color: c.boxFill, borderColor: c.up, borderWidth: 2 },
            data: [[v[0]!, q(0.25), q(0.5), q(0.75), v[v.length - 1]!]],
          },
        ],
      }
    }
  }
}
