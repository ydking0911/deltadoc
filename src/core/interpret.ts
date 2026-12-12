// 코드가 계산하는 해석 후보 (기획서 v0.2 5.2절). 숫자로 확인할 수 있는 것만 낸다.
// 숫자가 맞아떨어지지 않으면(하위 항목 합 ≠ 합계 변화, 방향이 어긋남) 해석을 내지 않는다. 틀린 해석보다 없는 편이 낫다.
// 지난 계획 대비는 보고서에서 목표 숫자를 읽어야 하므로 여기서 다루지 않는다. LLM 해석 후보는 따로 붙는다.
import type { ChartPoint, ChartSpec } from '../shared/charts'
import type { Card, Option } from '../shared/choices'
import { chooseChart } from './choose-chart.ts'
import { calcId, rate, splitCardId, type ItemSeries, type PatternInput } from './find-patterns.ts'
import { num } from './units.ts'

export const MAX_CODE_INTERPRETATIONS = 2 // 기획서 14절: 패턴마다 코드 해석 2개까지
export const SUM_TOLERANCE = 0.005 // 하위 항목 변화의 합과 합계 변화의 차이. 합계 값의 0.5%까지는 반올림으로 본다

/** 합계 = Σ(부호 × 하위 항목). 예: 영업이익 = 영업수익 − 영업비용 */
export interface Breakdown {
  total: string
  parts: { item: string; sign: 1 | -1 }[]
}

export interface InterpretInput extends PatternInput {
  breakdowns?: Breakdown[]
}

type Pair = [ChartPoint, ChartPoint]

/** 카드 ID → 코드 해석 선택지 */
export function interpret(cards: Card[], input: InterpretInput): Record<string, Option[]> {
  const byName = new Map(input.items.map((s) => [s.item, s]))
  const out: Record<string, Option[]> = {}
  for (const card of cards) {
    const { pattern, item } = splitCardId(card.id)
    const s = byName.get(item)
    if (!s) continue
    // 카드가 보는 기간: 전년 대비 카드는 yoy 쌍, 나머지는 마지막 두 기간
    const pairOf = (x: ItemSeries): Pair | null => {
      if (pattern === 'yoy') return x.yoy ? [x.yoy.before, x.yoy.after] : null
      const [a, b] = [x.periods.at(-2), x.periods.at(-1)]
      return a && b ? [a, b] : null
    }
    const found = [
      pattern === 'margin' ? marginSplit(s, input, byName, pairOf) : null,
      contribution(s, input, byName, pairOf),
      pattern !== 'margin' ? marginSplit(s, input, byName, pairOf) : null,
      pattern === 'qoq' || pattern === 'flat' ? season(s) : null,
    ].filter((o) => o !== null)
    if (found.length) {
      out[card.id] = found.slice(0, MAX_CODE_INTERPRETATIONS).map(({ kind, ...o }) => ({ id: `${card.id}/${kind}`, ...o }))
    }
  }
  return out
}

/** 기여도: 합계 변화를 하위 항목 변화로 나눈다 */
function contribution(s: ItemSeries, input: InterpretInput, byName: Map<string, ItemSeries>, pairOf: (x: ItemSeries) => Pair | null) {
  const b = input.breakdowns?.find((x) => x.total === s.item)
  const total = pairOf(s)
  if (!b || !total) return null
  const parts = b.parts.map((p) => {
    const ps = byName.get(p.item)
    const pair = ps && pairOf(ps)
    if (!pair) return null
    const change = pair[1].value - pair[0].value
    return { item: p.item, name: `${p.item} ${change >= 0 ? '증가' : '감소'}`, pair, c: p.sign * change }
  })
  if (parts.some((p) => p === null)) return null
  const ps = parts as NonNullable<(typeof parts)[number]>[]
  const d = total[1].value - total[0].value
  const sum = ps.reduce((a, p) => a + p.c, 0)
  const scale = Math.max(Math.abs(total[0].value), Math.abs(total[1].value))
  if (d === 0 || Math.abs(sum - d) > scale * SUM_TOLERANCE) return null

  const same = ps.filter((p) => Math.sign(p.c) === Math.sign(d))
  const main = same.reduce((m, p) => (Math.abs(p.c) > Math.abs(m.c) ? p : m), same[0]!)
  const offsets = ps.filter((p) => Math.sign(p.c) === -Math.sign(d))
  const head = `${s.item} ${signedNum(d)} 중 가장 큰 요인은 ${main.name}(${signedNum(main.c)})`
  const label = offsets.length
    ? `${head}입니다. ${offsets.map((o) => `${o.name}(${signedNum(o.c)})`).join(', ')}가 일부를 상쇄했습니다.`
    : `${head}로, 전체 변화의 ${Math.round((main.c / d) * 100)}%입니다.`
  const chart = chooseChart({
    pattern: 'contribution',
    item: `${s.item} ${total[0].label} → ${total[1].label}`,
    unit: s.unit,
    start: total[0],
    parts: ps.map((p) => ({ label: p.name, value: p.c, sources: [...p.pair[0].sources, ...p.pair[1].sources] })),
    end: total[1],
  })
  const period = `${total[0].label}→${total[1].label}`
  const basis = [
    calcId('change', s.item, period),
    ...ps.map((p) => calcId('contribution', `${s.item}/${p.item}`, period)),
    ...(offsets.length ? [] : [calcId('share', `${s.item}/${main.item}`, period)]),
  ]
  return { kind: 'contribution', label, sources: chart.series.flatMap((x) => x.points.flatMap((pt) => pt.sources)), chart, basis }
}

/** 이익률 분해: 수익 증감률과 비용 증감률을 비교한다. 영업이익 = 영업수익 − 영업비용 처럼 둘로 나뉠 때만 */
function marginSplit(s: ItemSeries, input: InterpretInput, byName: Map<string, ItemSeries>, pairOf: (x: ItemSeries) => Pair | null) {
  if (!input.margin || s.item !== input.margin.profit) return null
  const b = input.breakdowns?.find((x) => x.total === s.item)
  const costs = b?.parts.filter((p) => p.sign === -1) ?? []
  const hasRevenue = b?.parts.some((p) => p.item === input.margin!.revenue && p.sign === 1)
  if (!b || !hasRevenue || costs.length !== 1 || b.parts.length !== 2) return null
  const rev = byName.get(input.margin.revenue)
  const cost = byName.get(costs[0]!.item)
  const [rp, cp, pp] = [rev && pairOf(rev), cost && pairOf(cost), pairOf(s)]
  if (!rev || !cost || !rp || !cp || !pp) return null
  if ([...rp, ...cp].some((p) => p.value <= 0)) return null
  const rr = rate(rp[0].value, rp[1].value)!
  const rc = rate(cp[0].value, cp[1].value)!
  const m0 = (pp[0].value / rp[0].value) * 100
  const m1 = (pp[1].value / rp[1].value) * 100
  // 비용이 수익보다 빨리 늘면(덜 줄면) 이익률이 떨어진다. 실제 이익률 방향과 다르면 말하지 않는다
  if (rc === rr || (rc > rr) !== (m1 < m0)) return null
  const label = `${rev.item} ${signedPct(rr)}, ${cost.item} ${signedPct(rc)}로 비용 증감률이 수익 증감률보다 ${rc > rr ? '높아' : '낮아'} 이익률이 ${m0.toFixed(1)}%에서 ${m1.toFixed(1)}%로 ${m1 < m0 ? '낮아' : '높아'}졌습니다.`
  const chart: ChartSpec = {
    kind: 'bar-compare',
    title: `${pp[0].label} → ${pp[1].label} 증감률`,
    series: [{
      name: '증감률',
      unit: '%',
      points: [
        { label: rev.item, value: rr, sources: [...rp[0].sources, ...rp[1].sources] },
        { label: cost.item, value: rc, sources: [...cp[0].sources, ...cp[1].sources] },
      ],
    }],
  }
  const basis = [
    calcId('rate', rev.item, `${rp[0].label}→${rp[1].label}`),
    calcId('rate', cost.item, `${cp[0].label}→${cp[1].label}`),
    calcId('margin', `${s.item}률`, rp[0].label),
    calcId('margin', `${s.item}률`, rp[1].label),
  ]
  return { kind: 'margin-split', label, sources: [...rp, ...cp, ...pp].flatMap((p) => p.sources), chart, basis }
}

/** 계절성: 지난해 같은 분기의 방향과 비교한다. 지난해 분기 값이 있을 때만 */
function season(s: ItemSeries) {
  const q = s.periods
  const ly = s.lastYear
  const i = q.length - 1
  if (!ly || i < 1 || !ly[i] || !ly[i - 1]) return null
  const now = Math.sign(q[i]!.value - q[i - 1]!.value)
  const then = Math.sign(ly[i]!.value - ly[i - 1]!.value)
  if (now === 0 || then === 0) return null
  const dir = (x: number) => (x > 0 ? '증가' : '감소')
  const lastRate = rate(ly[i - 1]!.value, ly[i]!.value)
  const was = `지난해 같은 분기(${ly[i - 1]!.label} → ${ly[i]!.label})는 ${lastRate === null ? dir(then) : signedPct(lastRate)}`
  const label = now === then
    ? `${q[i]!.label} ${dir(now)}는 지난해와 같은 흐름입니다. ${was}였습니다.`
    : `${q[i]!.label} ${dir(now)}는 지난해와 다른 흐름입니다. ${was}였습니다.`
  const chart = chooseChart({ pattern: 'season', item: s.item, unit: s.unit, thisYear: q, lastYear: ly })
  const basis = lastRate === null ? [] : [calcId('rate', s.item, `${ly[i - 1]!.label}→${ly[i]!.label}`)]
  return { kind: 'season', label, sources: [q[i - 1]!, q[i]!, ly[i - 1]!, ly[i]!].flatMap((p) => p.sources), chart, basis }
}

const signedNum = (v: number) => `${v > 0 ? '+' : ''}${num(v)}`
const signedPct = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`
