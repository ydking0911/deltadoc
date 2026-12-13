// 계산 결과 목록 (기획서 v0.2 7절 3단계). 보고서에 들어가는 모든 숫자는 여기 있어야 한다.
// 결과마다 ID와 원본 위치가 붙는다. LLM 해석 후보는 이 ID를 근거로 대고, 검수는 문장의 숫자를 이 목록과 대조한다.
import type { ChartPoint } from '../shared/charts'
import type { SourceRef } from '../shared/sources'
import { calcId, marginProfits, rate, streak, type ItemSeries } from './find-patterns.ts'
import type { InterpretInput } from './interpret.ts'

export type CalcKind = 'value' | 'change' | 'rate' | 'margin' | 'margin-pp' | 'streak' | 'contribution' | 'share' | 'mix'

export interface CalcResult {
  id: string // 'rate:영업이익:3Q→4Q'
  kind: CalcKind
  item: string
  period: string // '4Q' 또는 '3Q→4Q'
  value: number
  unit: string // 항목 단위, '%', '%p', '분기', '년'
  sources: SourceRef[]
}

type Pair = [ChartPoint, ChartPoint]

export function calculate(input: InterpretInput): CalcResult[] {
  const out: CalcResult[] = []
  const add = (kind: CalcKind, item: string, period: string, value: number, unit: string, from: ChartPoint[]) =>
    out.push({ id: calcId(kind, item, period), kind, item, period, value, unit, sources: from.flatMap((p) => p.sources) })
  const span = ([a, b]: Pair) => `${a.label}→${b.label}`

  /** 한 항목이 비교하는 쌍: 이어진 기간들, 전년 비교, 지난해 이어진 분기들 */
  const pairsOf = (s: ItemSeries): Pair[] => [
    ...consecutive(s.periods),
    ...sameQuarter(s.periods),
    ...(s.yoy ? [[s.yoy.before, s.yoy.after] as Pair] : []),
    ...consecutive(s.lastYear ?? []),
  ]

  for (const s of input.items) {
    const points = [...s.periods, ...(s.yoy ? [s.yoy.before, s.yoy.after] : []), ...(s.lastYear ?? [])]
    for (const p of points) add('value', s.item, p.label, p.value, s.unit, [p])
    for (const pair of pairsOf(s)) {
      add('change', s.item, span(pair), pair[1].value - pair[0].value, s.unit, pair)
      const r = rate(pair[0].value, pair[1].value)
      if (r !== null) add('rate', s.item, span(pair), r, '%', pair)
    }
    const n = streak(s.periods)
    if (n !== 0) add('streak', s.item, s.periods.at(-1)!.label, n, input.period ?? '분기', s.periods.slice(-Math.abs(n) - 1))
  }

  const byName = new Map(input.items.map((s) => [s.item, s]))
  const rev = input.margin && byName.get(input.margin.revenue)
  for (const profit of rev ? marginProfits(input) : []) {
    const op = byName.get(profit)
    if (!op) continue
    // 기간 이름으로 맞춘다. 빈 기간이 있는 행(read-numbers)은 두 항목 모두 값이 있는 기간만 본다
    const m = rev!.periods.flatMap((r): ChartPoint[] => {
      const o = op.periods.find((x) => x.label === r.label)
      return o && r.value !== 0 ? [{ label: r.label, value: (o.value / r.value) * 100, sources: [...o.sources, ...r.sources] }] : []
    })
    const name = `${op.item}률`
    for (const p of m) add('margin', name, p.label, p.value, '%', [p])
    for (const pair of [...consecutive(m), ...sameQuarter(m)]) add('margin-pp', name, span(pair), pair[1].value - pair[0].value, '%p', pair)
    // 연간 이익률 (4분기 보고서의 연간 열)
    if (rev!.yoy && op.yoy && rev!.yoy.before.value !== 0 && rev!.yoy.after.value !== 0) {
      const y = ([[rev!.yoy.before, op.yoy.before], [rev!.yoy.after, op.yoy.after]] as const).map(([r, o]): ChartPoint => ({ label: r.label, value: (o.value / r.value) * 100, sources: [...o.sources, ...r.sources] }))
      for (const p of y) add('margin', name, p.label, p.value, '%', [p])
      add('margin-pp', name, span([y[0]!, y[1]!]), y[1]!.value - y[0]!.value, '%p', y)
    }
  }

  // 구성비: 모두 더하는 구성(매출 = 부문 합)이면 기간마다 하위 항목 비중. 실제 IR의 "매출 비중: 플랫폼 54%, 콘텐츠 46%"
  for (const b of input.breakdowns ?? []) {
    const total = byName.get(b.total)
    if (!total || b.parts.some((p) => p.sign !== 1)) continue
    for (const part of b.parts) {
      const ps = byName.get(part.item)
      ps?.periods.forEach((p, i) => {
        const t = total.periods[i]
        if (t && t.label === p.label && t.value !== 0) add('mix', `${b.total}/${part.item}`, p.label, (p.value / t.value) * 100, '%', [p, t])
      })
    }
  }

  // 기여도: 합계 변화 중 하위 항목 몫. 부호를 붙인 기여(영업비용 증가 → −)와 비율
  for (const b of input.breakdowns ?? []) {
    const total = byName.get(b.total)
    if (!total) continue
    for (const tp of pairsOf(total)) {
      const d = tp[1].value - tp[0].value
      for (const part of b.parts) {
        const ps = byName.get(part.item)
        const pp = ps && pairsOf(ps).find((x) => span(x) === span(tp))
        if (!pp) continue
        const c = part.sign * (pp[1].value - pp[0].value)
        add('contribution', `${b.total}/${part.item}`, span(tp), c, total.unit, pp)
        if (d !== 0) add('share', `${b.total}/${part.item}`, span(tp), (c / d) * 100, '%', [...tp, ...pp])
      }
    }
  }
  return out
}

function consecutive(points: ChartPoint[]): Pair[] {
  return points.slice(1).map((p, i) => [points[i]!, p])
}

/** 연도 붙은 분기(1Q23…4Q24)에서 지난해 같은 분기와의 쌍. 분기 보고서의 YoY 열이 쓴다 */
function sameQuarter(points: ChartPoint[]): Pair[] {
  const at = new Map(points.map((p) => [p.label, p]))
  return points.flatMap((p) => {
    const m = /^([1-4])Q(\d{2})$/.exec(p.label)
    const before = m && at.get(`${m[1]}Q${String(Number(m[2]) - 1).padStart(2, '0')}`)
    return before ? [[before, p] as Pair] : []
  })
}
