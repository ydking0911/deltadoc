// 보여주기 선택지: 고른 데이터를 어떤 그래프나 표로 보일지. LLM 없이 데이터 모양으로 만든다 (그래프 규칙은 choose-chart).
// 사용자는 미리 그린 것을 보고 고른다. 맨 끝은 늘 "문장만"이다.
import type { ChartKind } from '../shared/charts'
import type { Card, Option } from '../shared/choices'
import { chooseChart } from './choose-chart.ts'
import { splitCardId } from './find-patterns.ts'
import type { InterpretInput } from './interpret.ts'
import type { ReportStyle } from './report-style.ts'
import { periodsOf } from './report-lines.ts'
import { num } from './units.ts'

/** 표·추이에 보이는 최근 기간 수 */
export const VIEW_PERIODS = 5

const KIND_NAME: Record<ChartKind, string> = {
  'bar-compare': '막대 비교',
  line: '추이 꺾은선',
  'bar-zero': '0선 막대',
  'bar-line': '막대와 이익률 꺾은선',
  waterfall: '증감 폭포',
  pie: '구성 원그래프',
  'stacked-100': '구성 100% 막대',
  'season-lines': '올해·작년 꺾은선',
  box: '분포 상자',
  bar: '막대',
}

export function viewOptions(cards: Card[], input: InterpretInput, style?: ReportStyle): Option[] {
  const out: Option[] = []
  const add = (o: Option) => out.some((x) => x.chart?.kind === o.chart?.kind && x.chart?.title === o.chart?.title) || out.push(o)
  const byName = new Map(input.items.map((s) => [s.item, s]))
  const items = [...new Set(cards.map((c) => splitCardId(c.id).item))].flatMap((i) => (byName.has(i) ? [byName.get(i)!] : []))

  // 추이 그래프. 보고서에 차트가 있으면 그 모양(막대·꺾은선, 기간 수)으로 그리고 맨 앞에 둔다
  const trend = (s: (typeof items)[number]) => {
    const points = s.periods.slice(-(style?.chart?.periods ?? VIEW_PERIODS))
    if (points.length < 3) return
    const chart = chooseChart({ pattern: 'streak', item: s.item, unit: s.unit, points })
    const kind = style?.chart?.kind === 'bar' ? 'bar' : chart.kind
    add({ id: `trend:${s.item}`, label: `${KIND_NAME[kind]} · ${s.item} 최근 ${points.length}개 기간${style?.chart ? ' (보고서 차트 모양)' : ''}`, chart: { ...chart, kind } })
  }
  if (style?.chart) items.forEach(trend)
  for (const c of cards) add({ id: `chart:${c.id}`, label: `${KIND_NAME[c.chart.kind]} · ${c.chart.title}`, chart: c.chart })
  for (const s of items) {
    trend(s)
    // 합계 항목이면 이번 기간의 구성. 빼는 부분이 있는 합계(영업이익 = 매출 - 비용)는 구성이 아니다
    const b = input.breakdowns?.find((x) => x.total === s.item)
    const parts = b?.parts.map((p) => byName.get(p.item))
    if (b && parts?.every((p) => p?.periods.length) && b.parts.every((p) => p.sign === 1)) {
      const at = (x: (typeof parts)[number]) => x!.periods.at(-1)!
      const chart = chooseChart({ pattern: 'share', item: `${s.item} 구성 (${at(s).label})`, unit: s.unit, total: at(s), parts: parts.map((p) => ({ ...at(p), label: p!.item })) })
      add({ id: `share:${s.item}`, label: `${KIND_NAME[chart.kind]} · ${s.item} 구성`, chart })
    }
  }
  if (items.length) {
    const labels = periodsOf(items).slice(-VIEW_PERIODS)
    const rows = items.map((s) => [`${s.item} (${s.unit})`, ...labels.map((l) => {
      const v = s.periods.find((p) => p.label === l)?.value
      return v === undefined ? '' : num(v)
    })])
    out.push({ id: 'table', label: `표 · ${items.map((s) => s.item).join(', ')}`, table: [['항목', ...labels], ...rows] })
    // 지난 기간과 이번 기간, 증감, 증감률
    const two = items.filter((s) => s.periods.length >= 2)
    if (two.length) {
      const [prev, cur] = two[0]!.periods.slice(-2).map((p) => p.label)
      const sign = (v: number, t: string) => `${v > 0 ? '+' : ''}${t}`
      out.push({
        id: 'table:qoq',
        label: `전분기 대비 표 · ${two.map((s) => s.item).join(', ')}`,
        table: [['항목', prev!, cur!, '증감', '증감률'], ...two.map((s) => {
          const [a, b] = s.periods.slice(-2).map((p) => p.value) as [number, number]
          return [`${s.item} (${s.unit})`, num(a), num(b), sign(b - a, num(b - a)), a ? sign(b - a, `${((b - a) / Math.abs(a) * 100).toFixed(1)}%`) : '-']
        })],
      })
    }
  }
  out.push({ id: 'text', label: '그래프·표 없이 문장만' })
  return out
}

/** 보여주기 줄의 위치 꼬리표. 숫자는 코드가 원본 셀에서 바로 옮긴 것이라 문장 검수(근거 대조)를 거치지 않는다 */
export const VIEW_TAG = '#보여주기'

/**
 * 고른 그래프·표를 마크다운 블록으로. 표는 마크다운 표, 그래프는 값만 담은 ```chart 블록(화면이 그리고, DOCX는 차트로 바꾼다).
 * 문장만이면 null
 */
export function viewMarkdown(view: Option): string | null {
  if (view.table) {
    const [head, ...rows] = view.table
    return [head!, head!.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n')
  }
  if (!view.chart) return null
  const { kind, title, series } = view.chart
  const plain = series.map((s) => ({ ...s, points: s.points.map(({ label, value }) => ({ label, value, sources: [] })) }))
  return `\`\`\`chart\n${JSON.stringify({ kind, title, series: plain })}\n\`\`\``
}
