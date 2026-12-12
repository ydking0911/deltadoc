// 패턴 후보 규칙 (기획서 v0.2 5.1절). LLM이 "중요해 보이는 것"을 고르지 않는다.
// 이번 기간 = periods의 마지막 점. 기간은 분기 또는 연도다. 후보는 기준을 크게 넘은 순으로 낸다.
// 카드에는 계산식과 기준을 함께 둔다. 사용자가 카드만 보고 맞는지 확인할 수 있어야 한다.
import type { ChartPoint } from '../shared/charts'
import type { Card } from '../shared/choices'
import { chooseChart, type ChartInput } from './choose-chart.ts'
import { num } from './units.ts'

export interface Thresholds {
  jumpPct: number // 급변: 증감률 절댓값이 이 값 이상
  flatPct: number // 변동 없음: 증감률 절댓값이 이 값 미만
  streak: number // 연속 증가·감소: 같은 방향 변화가 이 횟수 이상
  marginPp: number // 이익률 변화: 절댓값이 이 %p 이상
}
// 기준값은 config/pattern-thresholds.json 에 둔다. core는 파일을 읽지 않으므로 부르는 쪽이 넘긴다

export interface ItemSeries {
  item: string
  unit: string
  /** 오래된 기간부터. 마지막이 이번 기간 */
  periods: ChartPoint[]
  /** 분기 자료일 때 전년 동기(또는 연간) 비교. 수치 파일에 있을 때만 */
  yoy?: { before: ChartPoint; after: ChartPoint }
  /** 분기 자료일 때 지난해 같은 분기들. periods와 같은 순서. 계절성 해석에 쓴다 */
  lastYear?: ChartPoint[]
  /** 이익 항목이면 흑자↔적자 전환을 본다 */
  profit?: boolean
  /** 손익 표 아래 주요 지표 표의 항목. 보고서 표 칸에만 쓴다: 카드를 내지 않고 보고서 단위로 바꾸지 않는다 */
  extra?: boolean
}

export interface PatternInput {
  items: ItemSeries[]
  /** 이익률을 계산할 항목 이름 (예: 영업수익, 영업이익) */
  margin?: { revenue: string; profit: string }
  /** 기간 단위. 카드 문구('전분기 대비', '3분기 연속')에 쓴다. 기본 분기 */
  period?: Period
  /** 지난 분기 보고서 문장에 나온 항목(수치 파일 이름). 급변이 아니어도 전분기 대비 카드를 낸다. 안 내면 그 문장에 지난 값이 남는다 */
  mentioned?: string[]
  /** 수치 파일에만 있고 지난 보고서에 짝이 없는 항목. 급변이 아니어도 전분기 대비 카드를 내서 다룰지 묻는다 */
  fresh?: string[]
}

export type Period = '분기' | '년'
const prev = (p: Period) => (p === '년' ? '전년' : '전분기')

interface Found {
  score: number // 기준 대비 몇 배 넘었나. 정렬에만 쓴다
  card: Card
}

const FIRST = Number.MAX_SAFE_INTEGER // 부호 전환은 기준값이 없으므로 항상 맨 앞
const LAST = 0 // 변동 없음은 넘은 것이 아니므로 맨 뒤

export function findPatterns(input: PatternInput, t: Thresholds): Card[] {
  const found = input.items.filter((s) => !s.extra).flatMap((s) => itemPatterns(s, t, input.period ?? '분기', input.mentioned?.includes(s.item) ? '지난 보고서에 이 항목 문장이 있음' : input.fresh?.includes(s.item) ? '지난 보고서에 없는 항목' : undefined))
  const margin = input.margin && marginPattern(input.items, input.margin, t)
  if (margin) found.push(margin)
  // 지난 보고서에 문장이 있는 항목의 카드를 먼저 묻는다. 고르지 않으면 그 문단에 지난 값이 남아 검수에서 멈추기 때문이다.
  // 그 안과 나머지는 기준을 크게 넘은 순. 중요도를 고르는 것이 아니라 보고서에 자리가 있는지만 본다
  const inReport = (f: Found) => (input.mentioned ?? []).includes(f.card.id.slice(f.card.id.indexOf(':') + 1)) ? 1 : 0
  return found.sort((a, b) => inReport(b) - inReport(a) || b.score - a.score).map((f) => f.card)
}

/** why: 급변이 아니어도 전분기 대비 카드를 내는 이유(지난 보고서에 문장이 있음, 지난 보고서에 없는 항목). 없으면 내지 않는다 */
function itemPatterns(s: ItemSeries, t: Thresholds, period: Period, why?: string): Found[] {
  const out: Found[] = []
  const q = s.periods
  const before = q.at(-2)
  const after = q.at(-1)
  if (before && after) {
    if (s.profit && Math.sign(before.value) * Math.sign(after.value) < 0) {
      out.push(
        found(FIRST, `sign-flip:${s.item}`, `${s.item} ${after.label} ${after.value < 0 ? '적자' : '흑자'} 전환`,
          [`${before.label} ${num(before.value)} → ${after.label} ${num(after.value)}`, '기준: 부호가 바뀜'],
          { pattern: 'sign-flip', item: s.item, unit: s.unit, points: q }, values(s.item, before, after)),
      )
    }
    const r = rate(before.value, after.value)
    if (r !== null && Math.abs(r) >= t.jumpPct) {
      out.push(
        found(Math.abs(r) / t.jumpPct, `qoq:${s.item}`, `${s.item} ${prev(period)} 대비 ${change(s, before, after, r)}`,
          [formula(before, after, r), `기준: 절댓값 ${t.jumpPct}% 이상`],
          { pattern: 'qoq', item: s.item, unit: s.unit, before, after },
          [...values(s.item, before, after), calcId('rate', s.item, span(before, after))]),
      )
    } else if (r !== null && Math.abs(r) < t.flatPct) {
      out.push(
        found(LAST, `flat:${s.item}`, `${s.item} ${prev(period)}와 거의 같음 (${signed(r)}%)`,
          [formula(before, after, r), `기준: 절댓값 ${t.flatPct}% 미만`],
          { pattern: 'flat', item: s.item, unit: s.unit, before, after },
          [...values(s.item, before, after), calcId('rate', s.item, span(before, after))]),
      )
    } else if (r !== null && why) {
      out.push(
        found(LAST, `qoq:${s.item}`, `${s.item} ${prev(period)} 대비 ${change(s, before, after, r)}`,
          [formula(before, after, r), `기준: ${why}`],
          { pattern: 'qoq', item: s.item, unit: s.unit, before, after },
          [...values(s.item, before, after), calcId('rate', s.item, span(before, after))]),
      )
    }
  }

  if (s.yoy) {
    const { before: b, after: a } = s.yoy
    const r = rate(b.value, a.value)
    if (r !== null && Math.abs(r) >= t.jumpPct) {
      out.push(
        found(Math.abs(r) / t.jumpPct, `yoy:${s.item}`, `${s.item} 전년 대비 ${change(s, b, a, r)}`,
          [formula(b, a, r), `기준: 절댓값 ${t.jumpPct}% 이상`],
          { pattern: 'yoy', item: s.item, unit: s.unit, before: b, after: a },
          [...values(s.item, b, a), calcId('rate', s.item, span(b, a))]),
      )
    }
  }

  const n = streak(q)
  if (Math.abs(n) >= t.streak) {
    const shown = q.slice(-Math.abs(n) - 1)
    out.push(
      found(Math.abs(n) / t.streak, `streak:${s.item}`, `${s.item} ${Math.abs(n)}${period} 연속 ${n > 0 ? '증가' : '감소'}`,
        [shown.map((p) => `${p.label} ${num(p.value)}`).join(n > 0 ? ' < ' : ' > '), `기준: ${t.streak}${period} 이상`],
        { pattern: 'streak', item: s.item, unit: s.unit, points: q },
        [...values(s.item, ...shown), calcId('streak', s.item, q.at(-1)!.label)]),
    )
  }
  return out
}

function marginPattern(items: ItemSeries[], names: { revenue: string; profit: string }, t: Thresholds): Found | null {
  const rev = items.find((s) => s.item === names.revenue)
  const op = items.find((s) => s.item === names.profit)
  if (!rev || !op || rev.periods.length !== op.periods.length) return null
  if (rev.periods.some((p) => p.value === 0)) return null
  const margin: ChartPoint[] = rev.periods.map((r, i) => {
    const o = op.periods[i]!
    return { label: r.label, value: (o.value / r.value) * 100, sources: [...o.sources, ...r.sources] }
  })
  const a = margin.at(-2)
  const b = margin.at(-1)
  if (!a || !b) return null
  const d = b.value - a.value
  if (Math.abs(d) < t.marginPp) return null
  return found(Math.abs(d) / t.marginPp, `margin:${op.item}`, `${op.item}률 ${a.value.toFixed(1)}% → ${b.value.toFixed(1)}%`,
    [`${op.item} ÷ ${rev.item}: ${a.label} ${a.value.toFixed(1)}% → ${b.label} ${b.value.toFixed(1)}% (${signed(d)}%p)`, `기준: 절댓값 ${t.marginPp}%p 이상`],
    { pattern: 'margin', unit: rev.unit, revenue: rev.periods, margin },
    [calcId('margin', `${op.item}률`, a.label), calcId('margin', `${op.item}률`, b.label), calcId('margin-pp', `${op.item}률`, span(a, b))])
}

/** 계산 결과 ID (calculate.ts). 카드와 해석이 근거로 단다 */
export const calcId = (kind: string, item: string, period: string) => `${kind}:${item}:${period}`
const span = (a: ChartPoint, b: ChartPoint) => `${a.label}→${b.label}`
const values = (item: string, ...ps: ChartPoint[]) => ps.map((p) => calcId('value', item, p.label))

/** 항목 맞추기에 넘길 수치 쪽 이름: 수치 파일 항목 + 계산한 이익률(영업이익률). 보고서 표에 이익률 행이 있으면 짝이 된다 */
export const numberNames = (input: PatternInput) => [...input.items.map((s) => s.item), ...marginProfits(input).map((p) => `${p}률`)]

/** 매출 대비 이익률을 계산하는 이익 항목: 영업이익이 먼저, 다음은 다른 이익 항목(당기순이익 등). 보고서 표의 "당기순이익률" 행에 쓴다 */
export const marginProfits = (input: PatternInput): string[] =>
  input.margin ? [input.margin.profit, ...input.items.filter((s) => s.profit && !s.extra && s.item !== input.margin!.profit).map((s) => s.item)] : []

/** 카드 ID는 '패턴:항목'이다 */
export function splitCardId(id: string): { pattern: string; item: string } {
  const i = id.indexOf(':')
  return { pattern: id.slice(0, i), item: id.slice(i + 1) }
}

/** 증감률(%). 이전 값이 0이거나 부호가 바뀌면 증감률이 뜻이 없으므로 null */
export function rate(before: number, after: number): number | null {
  if (before === 0 || Math.sign(before) * Math.sign(after) < 0) return null
  return ((after - before) / Math.abs(before)) * 100
}

/** 마지막 변화와 같은 방향으로 이어진 변화 수. 증가면 양수, 감소면 음수 */
export function streak(points: ChartPoint[]): number {
  const dir = (i: number) => Math.sign(points[i]!.value - points[i - 1]!.value)
  const last = points.length - 1
  if (last < 1 || dir(last) === 0) return 0
  let n = 0
  for (let i = last; i >= 1 && dir(i) === dir(last); i--) n++
  return dir(last) * n
}

const found = (score: number, id: string, title: string, evidence: string[], input: ChartInput, basis: string[]): Found => ({
  score,
  card: { id, agent: 'find', title, evidence, chart: chooseChart(input), basis },
})
/** 이익 항목이 두 번 다 적자면 +/- 대신 적자 축소·확대로 적는다. "+91%"는 이익이 는 것처럼 읽힌다 */
const change = (s: ItemSeries, b: ChartPoint, a: ChartPoint, r: number) =>
  s.profit && b.value < 0 && a.value < 0 ? `적자 ${r > 0 ? '축소' : '확대'} ${Math.abs(r).toFixed(1)}%` : `${signed(r)}%`
const signed = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)}`
const formula = (b: ChartPoint, a: ChartPoint, r: number) =>
  `(${a.label} ${num(a.value)} − ${b.label} ${num(b.value)}) ÷ ${num(Math.abs(b.value))} = ${signed(r)}%`
