// 1단계 읽기: 셀 단위로 읽은 수치 시트에서 항목 × 기간 값을 꺼낸다 (기획서 v0.2 7절). 시트 배치를 손으로 적지 않는다.
// 머리 행 = 기간 이름(1Q, 1Q24, 2024)이 가장 많은 행. 분기 열이 둘 이상이면 분기 자료(연도 열은 전년 대비), 아니면 연간 자료.
// 항목은 A열, 모든 기간 열에 숫자가 있는 행만. 다음 머리 행(다음 표)이 나오면 멈춘다. 같은 이름이 또 나오면 처음 것만 쓴다.
// 영업비용 행이 없으면 매출 − 영업이익으로 계산해 넣고 두 셀을 출처로 단다 (기여도 해석에 쓴다).
import type { ChartPoint } from '../shared/charts'
import type { Breakdown, InterpretInput } from './interpret.ts'
import { normalize } from './match-items.ts'
import { parseNumber } from './parse-number.ts'

/** adapters 의 Sheet와 같은 모양 (core는 adapters를 import하지 않는다) */
export interface CellSheet {
  name: string
  cells: { address: string; row: number; col: number; text: string }[]
}

export interface BreakdownRule {
  total: string[]
  parts: [string[], 1 | -1][]
}

export interface ReadResult {
  input: InterpretInput
  /** 화면에 보여줄 읽은 방법. 사용자가 원본과 맞는지 확인한다 */
  notes: string[]
}

const QUARTER = /^([1-4])\s*(?:Q|분기)\s*'?(\d{2}|\d{4})?$/i
const YEAR = /^((?:19|20)\d{2})\s*년?$/
const MONEY = ['원', '천원', '백만원', '억원', '십억원', '조원']

export function readNumbers(sheet: CellSheet, rules: BreakdownRule[] = [], revenueNames = ['영업수익', '매출', '매출액']): ReadResult {
  const notes: string[] = []
  const rows = new Map<number, Map<number, string>>()
  for (const c of sheet.cells) {
    if (!rows.has(c.row)) rows.set(c.row, new Map())
    rows.get(c.row)!.set(c.col, c.text.trim())
  }
  const kindOf = (t: string) => (QUARTER.test(t) ? 'q' : YEAR.test(t) ? 'y' : null)
  const headCount = (cols: Map<number, string>) => [...cols.values()].filter(kindOf).length
  const [headRow] = [...rows.entries()]
    .map(([r, cols]) => [r, headCount(cols)] as const)
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
  if (!headRow || headRow[1] < 2) throw new Error('기간 이름(1Q, 2024 등)이 있는 머리 행을 찾지 못했습니다')
  const head = rows.get(headRow[0])!
  const cols = (k: 'q' | 'y') => [...head.entries()].filter(([, t]) => kindOf(t) === k)
  const unitCol = [...head.entries()].find(([, t]) => t === '단위')?.[0]
  const sheetUnit = sheet.cells.map((c) => c.text.match(/단위\s*[:：]\s*([^,)\s]+)/)?.[1]).find((u) => u && MONEY.includes(u))

  // 분기: 연도 붙은 이름이 섞이면 연도를 남기고, 아니면 1Q처럼 쓴다. 연도: 오름차순
  const q = cols('q').map(([col, t]) => {
    const [, n, y] = t.match(QUARTER)!
    return { col, n: Number(n), y: y ? Number(y.slice(-2)) : 0, text: t }
  })
  const quarterly = q.length >= 2
  const oneYear = new Set(q.map((x) => x.y)).size === 1
  const qCols = q.sort((a, b) => a.y - b.y || a.n - b.n).map((x) => ({ col: x.col, label: oneYear ? `${x.n}Q` : `${x.n}Q${String(x.y).padStart(2, '0')}` }))
  const yCols = cols('y')
    .map(([col, t]) => ({ col, label: t.match(YEAR)![1]! }))
    .sort((a, b) => Number(a.label) - Number(b.label))
  const periodCols = quarterly ? qCols : yCols
  notes.push(`${sheet.name} ${headRow[0]}행을 머리로 읽음: ${quarterly ? `분기 ${qCols.map((c) => c.label).join(', ')}` : `연도 ${yCols.map((c) => c.label).join(', ')}`}${quarterly && yCols.length >= 2 ? `, 전년 대비 ${yCols.at(-2)!.label} → ${yCols.at(-1)!.label}` : ''}`)

  const addr = (r: number, c: number) => sheet.cells.find((x) => x.row === r && x.col === c)!
  const point = (r: number, c: number, label: string): ChartPoint | null => {
    const t = rows.get(r)?.get(c)
    const v = t === undefined ? null : parseNumber(t)
    return v === null ? null : { label, value: v, sources: [{ file: 'numbers', at: `${sheet.name}!${addr(r, c).address}`, text: addr(r, c).text }] }
  }
  // 다음 표의 머리 행. 값 2,000이 셀 글자로 "2000"이면 연도처럼 보이므로, 분기 자료는 분기 이름만 세고 연간 자료는 겹치지 않는 연도만 센다
  const nextHead = (cs: Map<number, string>) => {
    const ts = [...cs.values()]
    if (quarterly) return ts.filter((t) => QUARTER.test(t)).length >= 2
    const ys = ts.filter((t) => YEAR.test(t))
    return new Set(ys).size >= 2
  }
  const items: InterpretInput['items'] = []
  let extraUnit: number | undefined // 이어 읽는 다음 표(주요 지표)의 단위 열
  for (const [r, cs] of [...rows.entries()].sort((a, b) => a[0] - b[0])) {
    if (r <= headRow[0]) continue
    if (nextHead(cs)) {
      // 같은 자리에 같은 기간 열이 있고 행마다 단위가 적힌 다음 표(주요 지표: 거래액 십억원, 이용자 천명)는 이어 읽는다.
      // ponytail: 단위 열 없는 다음 표(재무상태표)는 아직 안 읽는다. 보고서에 재무상태표가 나오면 그때 연다
      const u = [...cs.entries()].find(([, t]) => t === '단위')?.[0]
      if (u !== undefined && periodCols.every((p) => cs.get(p.col) === head.get(p.col))) {
        extraUnit = u
        notes.push(`${r}행부터 다음 표(${cs.get(1) ?? '이름 없음'})도 읽음: 표 칸에만 쓰고 단위는 행에 적힌 대로`)
        continue
      }
      notes.push(`${r}행부터는 다음 표라 읽지 않음`)
      break
    }
    const name = cs.get(1)
    if (!name || items.some((s) => s.item === name)) continue
    const extra = extraUnit !== undefined
    const unit = extra ? cs.get(extraUnit!) : unitCol ? cs.get(unitCol) : (sheetUnit ?? '백만원')
    if (!unit || (extra ? unit.includes('%') : !MONEY.includes(unit))) continue // 비율·주식 수 등은 뺀다
    // 빈 칸이 있는 행도 이번·지난 기간 값이 있으면 읽고, 빈 기간만 뺀다 (공시가 일부 분기를 싣지 않는 일이 흔하다).
    // ponytail: 빈 기간을 건너뛴 앞뒤 값도 이어진 것으로 보아 "N분기 연속"을 센다. 틀리게 나오면 연속 판정에서 빈 기간을 끊는다
    const all = periodCols.map((p) => point(r, p.col, p.label))
    if (!all.at(-1) || !all.at(-2)) continue
    const periods = all.filter((p) => p !== null)
    if (periods.length < all.length) notes.push(`${r}행 ${name}: 빈 기간 ${periodCols.filter((_, k) => !all[k]).map((p) => p.label).join(', ')}은 빼고 읽음`)
    const [y0, y1] = quarterly ? yCols.slice(-2).map((p) => point(r, p.col, p.label)) : []
    items.push({
      item: name,
      unit,
      periods,
      ...(y0 && y1 ? { yoy: { before: y0, after: y1 } } : {}),
      profit: !extra && /이익|손익/.test(name),
      ...(extra ? { extra } : {}),
    })
  }
  if (!unitCol && !sheetUnit) notes.push('단위를 찾지 못해 백만원으로 봄')
  notes.push(`항목 ${items.length}개`)

  const find = (names: string[]) => items.find((s) => names.some((n) => normalize(n) === normalize(s.item)))?.item
  const revenue = find(revenueNames)
  const profit = find(['영업이익', '영업손익'])
  const [rev, op] = [revenue, profit].map((n) => items.find((s) => s.item === n))
  if (rev && op && !find(['영업비용']) && rev.unit === op.unit) {
    const item = `영업비용(${rev.item}−${op.item})`
    items.push({
      item,
      unit: rev.unit,
      periods: rev.periods.map((p, i) => ({ label: p.label, value: p.value - op.periods[i]!.value, sources: [...p.sources, ...op.periods[i]!.sources] })),
    })
    notes.push(`영업비용 행이 없어 ${item}로 계산함`)
  }
  const breakdowns: Breakdown[] = rules.flatMap((rule) => {
    const total = find(rule.total)
    const parts = rule.parts.flatMap(([names, sign]) => {
      const item = find(names)
      return item ? [{ item, sign }] : []
    })
    return total && parts.length >= 2 ? [{ total, parts }] : []
  })
  for (const b of sumsBelow(items.filter((s) => !s.extra))) {
    if (breakdowns.some((x) => x.total === b.total)) continue
    breakdowns.push(b)
    notes.push(`${b.total} = ${b.parts.map((p) => p.item).join(' + ')}`)
  }
  return {
    input: { items, period: quarterly ? '분기' : '년', ...(revenue && profit ? { margin: { revenue, profit } } : {}), breakdowns },
    notes,
  }
}

/**
 * 행 순서로 합계 구조를 찾는다 (실제 IR의 매출 → 부문 → 사업, 영업비용 → 비용 항목).
 * 이익 행을 만나면 멈춘다. 바로 아래 행부터 더해 가며(이미 찾은 하위 행은 건너뜀) 모든 기간에 합이 같아지면 하위 항목이다. 반올림 차이는 0.1%까지 본다.
 */
function sumsBelow(items: InterpretInput['items']): Breakdown[] {
  const end = items.map((_, i) => i) // 행 i의 하위 행이 끝나는 곳
  const out: Breakdown[] = []
  for (let i = items.length - 1; i >= 0; i--) {
    const total = items[i]!.periods.map((p) => p.value)
    const same = (acc: number[]) => acc.every((a, k) => Math.abs(a - total[k]!) <= Math.max(1, Math.abs(total[k]!) * 0.001))
    let acc = total.map(() => 0)
    const kids: number[] = []
    // 이익 행은 하위 항목이 아니다 (영업수익 = 영업비용 + 영업이익은 맞지만 구성이 아니다)
    for (let j = i + 1; j < items.length && items[j]!.unit === items[i]!.unit && !items[j]!.profit; j = end[j]! + 1) {
      kids.push(j)
      acc = acc.map((a, k) => a + (items[j]!.periods[k]?.value ?? NaN))
      if (same(acc)) break
    }
    if (kids.length < 2 || !same(acc)) continue
    end[i] = end[kids.at(-1)!]!
    out.unshift({ total: items[i]!.item, parts: kids.map((k) => ({ item: items[k]!.item, sign: 1 as const })) })
  }
  return out
}
