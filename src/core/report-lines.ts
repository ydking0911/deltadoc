// 6단계 수정 목록 만들기 (기획서 v0.2 7절). 지난 분기 보고서 마크다운(kordoc parse 결과)에 위치를 붙여 수정 줄을 만든다.
// 위치: b{n} 은 빈 줄로 나눈 n번째 블록(제목·문단), b{n}:r{행}:c{열} 은 표 칸, b{n}+ 는 n번째 블록 뒤에 새 문단.
// 8단계는 applyLines 로 고친 마크다운을 형식 어댑터(HWPX는 kordoc patch)에 넘긴다.
import type { ChangeLine } from '../shared/changes'
import type { Picked, Selection } from '../shared/choices'
import type { CalcResult } from './calculate.ts'
import { numbersIn } from './check-numbers.ts'
import { splitCardId } from './find-patterns.ts'
import type { ItemPair } from './match-items.ts'

export function blocks(markdown: string): string[] {
  return markdown
    .replace(/\r\n/g, '\n')
    .split(/\n\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean)
}

/**
 * 표 숫자 갱신 줄. 사용자 선택 없이 들어간다.
 * 표 머리에서 수치 파일 기간과 숫자가 같은 열(3분기 = 3Q)을 찾아 한 기간씩 민다(2분기|3분기 → 3분기|4분기).
 * 민 열은 그 기간 값으로, "대비" 열은 마지막 두 기간의 증감률로 채운다. 제목의 지난 기간 이름도 바꾼다.
 * 이익률 행(영업이익률)은 계산한 이익률과 %p 차이로 채운다.
 * periods는 수치 파일의 기간 이름(오래된 것부터, 마지막이 이번 기간).
 */
export function tableLines(markdown: string, calc: CalcResult[], pairs: ItemPair[], periods: string[]): ChangeLine[] {
  const out: ChangeLine[] = []
  const bs = blocks(markdown)
  const value = (id: string) => calc.find((c) => c.id === id)
  let renamed: { from: string; to: string } | undefined

  bs.forEach((b, bi) => {
    if (!isTable(b)) return
    const rows = b.split('\n').map(cells)
    const head = rows[0]!
    const at = head.map((h) => periods.findIndex((p) => digits(h) !== undefined && digits(p) === digits(h)))
    // 이번 기간이 이미 있거나 기간 열이 없으면 건드리지 않는다
    if (!at.some((k) => k >= 0) || at.includes(periods.length - 1)) return
    const next = at.map((k) => (k >= 0 ? periods[k + 1] : undefined))
    const shifted = next.flatMap((p, c) => (p ? [c] : []))
    const [ca, cb] = shifted.slice(-2)
    // 음수를 괄호로 쓰는 표(실제 IR의 "(1,917)")면 따라 쓴다
    const paren = rows.some((r) => r.some((x) => /^\([\d,.]+\)$/.test(x)))
    // "적자전환"·"적자지속" 같은 말 표기. 표에 있으면 띄어쓰기까지 따르고, 둘 다 적자인 대비 칸도 말로 쓴다
    const said = rows.flat().find((x) => /^(적자|흑자)\s?(전환|지속)$/.test(x))
    const word = (a: string, b: string) => `${a}${said?.includes(' ') ? ' ' : ''}${b}`

    head.forEach((h, c) => {
      if (!next[c]) return
      const to = h.replace(digits(h)!, digits(next[c]!)!)
      out.push(line(`b${bi}:r0:c${c}`, h, to, []))
      if (c === cb) renamed = { from: h, to }
    })
    rows.forEach((r, ri) => {
      if (ri === 0 || /^:?-+:?$/.test(r[0] ?? '')) return
      const pair = pairs.find((p) => p.report === r[0])
      if (!pair) return // 못 맞춘 행은 그대로 둔다. 지난 값이 남으면 staleValues 가 잡는다
      const margin = calc.some((x) => x.kind === 'margin' && x.item === pair.numbers)
      r.forEach((cell, c) => {
        const id =
          next[c] !== undefined
            ? `${margin ? 'margin' : 'value'}:${pair.numbers}:${next[c]}`
            : head[c]?.includes('대비') && ca !== undefined && cb !== undefined
              ? `${margin ? 'margin-pp' : 'rate'}:${pair.numbers}:${next[ca]}→${next[cb]}`
              : undefined
        const [b0, b1] = ca !== undefined && cb !== undefined ? [ca, cb].map((k) => value(`value:${pair.numbers}:${next[k]}`)) : []
        if (said && id?.startsWith('rate:') && b0 && b1 && b0.value < 0 && b1.value < 0) {
          out.push(line(`b${bi}:r${ri}:c${c}`, cell, word('적자', '지속'), [b0.id, b1.id]))
          return
        }
        const v = id && value(id)
        // 단위 글자는 지난 칸을 따른다 (실제 IR은 "%pt")
        const suffix = v && v.unit.startsWith('%') ? (cell.match(/%\w*$/)?.[0] ?? v.unit) : ''
        if (v) out.push(line(`b${bi}:r${ri}:c${c}`, cell, format(v.value, cell, suffix, paren), [v.id]))
        else if (id?.startsWith('rate:')) {
          // 증감률이 없다(부호가 바뀜, 지난 값 0). 지난 증감률을 남기지 않는다
          const flip = b0 && b1 && Math.sign(b0.value) * Math.sign(b1.value) < 0
          out.push(line(`b${bi}:r${ri}:c${c}`, cell, flip ? word(b1.value < 0 ? '적자' : '흑자', '전환') : '-', flip ? [b0.id, b1.id] : []))
        }
      })
    })
  })

  if (renamed) {
    bs.forEach((b, bi) => {
      if (b.startsWith('#') && b.includes(renamed!.from)) out.push(line(`b${bi}`, b, b.replaceAll(renamed!.from, renamed!.to), []))
    })
  }
  return out
}

/** 지난 보고서에서 항목 이름으로 시작하는 문단의 항목(수치 파일 이름). findPatterns 의 mentioned 로 넘긴다 */
export function mentionedItems(markdown: string, pairs: ItemPair[]): string[] {
  const bs = blocks(markdown)
  return pairs.filter((p) => bs.some((b) => startsWithTopic(b, p.report))).map((p) => p.numbers)
}

/**
 * 카드 하나의 선택으로 문단 수정 줄을 만든다 (코드만, LLM 다듬기 없음). 고른 문장을 순서대로 잇는다.
 * 그 항목으로 시작하는 문단을 바꾸고, 없으면 마지막 항목 문단 뒤에 새 문단을 넣는다.
 */
export function paragraphLine(markdown: string, selection: Selection, choiceIds: string[], pairs: ItemPair[]): ChangeLine {
  const { pattern, item } = splitCardId(selection.card.id)
  const report = pairs.find((p) => p.numbers === item)?.report ?? item
  const bs = blocks(markdown)
  const names = pattern === 'margin' ? [`${report}률`, report] : [report]
  const picked = [selection.wording, selection.interpretation, selection.cause, selection.outlook].filter((p) => p !== null)
  const after = picked.map(text).join(' ')
  const basis = [
    ...picked.flatMap((p) => ('option' in p ? (p.option.basis ?? []) : [])),
    // 원인·전망은 출처 문장이 근거다. 해석의 출처는 셀이라 넣지 않는다 (계산 결과 ID로 대조한다)
    ...[selection.cause, selection.outlook].flatMap((p) => (p && 'option' in p ? (p.option.sources ?? []).map((s) => s.text) : [])),
  ]
  for (const name of names) {
    const at = bs.findIndex((b) => startsWithTopic(b, name))
    if (at >= 0) return line(`b${at}`, bs[at]!, after, basis, choiceIds)
  }
  const topics = pairs.map((p) => p.report)
  const last = bs.findLastIndex((b) => topics.some((t) => startsWithTopic(b, t)))
  // 새 문단 위치에 항목 이름을 붙인다. 같은 항목(급변·이익률)은 한 문단으로 합치고, 다른 항목은 따로 넣는다
  return line(`b${last >= 0 ? last : bs.length - 1}+${report}`, '', after, basis, choiceIds)
}

/** 같은 위치의 줄을 하나로 합친다 (영업이익 급변 카드와 이익률 카드가 같은 문단을 고칠 때) */
export function mergeLines(lines: ChangeLine[]): ChangeLine[] {
  const by = new Map<string, ChangeLine>()
  for (const l of lines) {
    const prev = by.get(l.location)
    by.set(
      l.location,
      prev
        ? { ...prev, after: `${prev.after} ${l.after}`, basis: [...new Set([...prev.basis, ...l.basis])], choiceIds: [...new Set([...prev.choiceIds, ...l.choiceIds])] }
        : l,
    )
  }
  return [...by.values()]
}

/** 수정 줄을 마크다운에 반영한다. 지난 글이 위치의 글과 다르면 멈춘다 (엉뚱한 자리를 고치지 않게) */
export function applyLines(markdown: string, lines: ChangeLine[]): string {
  const bs = blocks(markdown)
  const inserts = new Map<number, string[]>()
  for (const l of lines) {
    const m = /^b(\d+)(?::r(\d+):c(\d+)|(\+.*))?$/.exec(l.location)
    const bi = Number(m?.[1])
    if (!m || bs[bi] === undefined) throw new Error(`${l.location}: 보고서에 없는 위치`)
    if (m[4]) {
      inserts.set(bi, [...(inserts.get(bi) ?? []), l.after])
    } else if (m[2]) {
      const rows = bs[bi]!.split('\n')
      const r = Number(m[2])
      const cs = cells(rows[r] ?? '')
      if (cs[Number(m[3])] !== l.before) throw new Error(`${l.location}: 지난 글이 다르다`)
      cs[Number(m[3])] = l.after
      rows[r] = `| ${cs.join(' | ')} |`
      bs[bi] = rows.join('\n')
    } else {
      if (bs[bi] !== l.before) throw new Error(`${l.location}: 지난 글이 다르다`)
      bs[bi] = l.after
    }
  }
  return `${bs.flatMap((b, i) => [b, ...(inserts.get(i) ?? [])]).join('\n\n')}\n`
}

/**
 * 9단계 결과 확인: 저장한 파일을 다시 읽은 것(got)이 기대한 결과(expected = applyLines)와 블록·표 칸까지 같은지 본다.
 * 고친 곳이 다른 칸에 들어가거나, 고르지 않은 곳이 바뀌어도 잡는다. 띄어쓰기 수와 표 구분 줄 모양(|---| 와 | --- |)은 보지 않는다
 */
export function compareReports(expected: string, got: string): string[] {
  const norm = (b: string) =>
    b.startsWith('|')
      ? b.split('\n').filter((r) => !/^\|[\s:|-]+\|$/.test(r.trim())).map((r) => cells(r).map(squash))
      : squash(b)
  const [e, g] = [blocks(expected), blocks(got)]
  const problems: string[] = []
  for (let i = 0; i < Math.max(e.length, g.length); i++) {
    const [a, b] = [e[i], g[i]]
    if (a === undefined || b === undefined) {
      problems.push(a === undefined ? `${i + 1}번째 블록: 기대하지 않은 글 "${b}"` : `${i + 1}번째 블록: 결과 파일에 없다 "${a}"`)
      continue
    }
    const [na, nb] = [norm(a), norm(b)]
    if (typeof na === 'string' || typeof nb === 'string') {
      if (na !== nb) problems.push(`${i + 1}번째 블록: 기대 "${squash(a)}" / 결과 "${squash(b)}"`)
      continue
    }
    for (let r = 0; r < Math.max(na.length, nb.length); r++) {
      for (let c = 0; c < Math.max(na[r]?.length ?? 0, nb[r]?.length ?? 0); c++) {
        if (na[r]?.[c] !== nb[r]?.[c]) problems.push(`${i + 1}번째 블록 표 ${r + 1}행 ${c + 1}열: 기대 "${na[r]?.[c] ?? ''}" / 결과 "${nb[r]?.[c] ?? ''}"`)
      }
    }
  }
  return problems
}

const squash = (s: string) => s.replace(/\s+/g, ' ').trim()

/**
 * 고치지 않은 문단·표 칸에 지난 기간(last)의 값이나 증감률이 남아 있는지 본다 (기획서 7절 "지난 분기 값이 같은 자리에 남으면 실패").
 * 숫자 대조는 수정 줄 안만 보므로, 수정 줄이 없는 자리는 여기서 본다.
 */
export function staleValues(markdown: string, lines: ChangeLine[], calc: CalcResult[], last: string, labels: string[] = []): string[] {
  const old = calc.filter(
    (c) => ((c.kind === 'value' || c.kind === 'margin') && c.period === last) || ((c.kind === 'rate' || c.kind === 'margin-pp') && c.period.endsWith(`→${last}`)),
  )
  const touched = new Set(lines.map((l) => l.location))
  const problems: string[] = []
  const check = (loc: string, text: string) => {
    if (touched.has(loc)) return
    for (const n of numbersIn(text, labels)) {
      const hit = old.find((c) => (c.unit === '%' || c.unit === '%p' ? c.unit : '') === n.unit && round(Math.abs(c.value), n.decimals) === Math.abs(n.value))
      if (hit) problems.push(`${loc}: 지난 값 "${n.raw}"가 남아 있다 (${hit.id})`)
    }
  }
  blocks(markdown).forEach((b, bi) => {
    if (b.startsWith('#')) return
    if (!isTable(b)) return check(`b${bi}`, b)
    b.split('\n').forEach((row, ri) => {
      if (ri === 0) return
      cells(row).forEach((cell, c) => c > 0 && check(`b${bi}:r${ri}:c${c}`, cell))
    })
  })
  return problems
}

const isTable = (b: string) => b.startsWith('|')
const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim())
/** 기간 이름의 숫자. "3분기" = "3Q" = 3. 숫자 묶음이 둘 이상이면("3Q24") 수치 파일 기간과 맞추지 않는다. ponytail: 연도 붙은 머리는 아직 못 민다 */
const digits = (s: string) => {
  const d = s.match(/\d+/g)
  return d?.length === 1 ? d[0] : undefined
}
const text = (p: Picked) => ('option' in p ? p.option.label : p.written)
const round = (v: number, d: number) => Number(v.toFixed(d))
/** "영업이익은 …", "영업이익이 …" 처럼 항목이 주어인 문단. "영업이익률은"은 영업이익 문단이 아니다 */
const startsWithTopic = (b: string, name: string) => !b.startsWith('#') && !isTable(b) && new RegExp(`^${escape(name)}(은|는|이|가|도|의|\\s)`).test(b)
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 지난 칸의 모양(소수 자리, +부호)과 표의 음수 표기(괄호)를 따라 쓴다. suffix는 %, %p 같은 단위 글자. ponytail: △ 표기는 아직 모른다 */
function format(v: number, old: string, suffix: string, paren = false): string {
  const d = old.match(/\.(\d+)/)?.[1]?.length ?? 0
  const s = Math.abs(v).toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d })
  if (v < 0 && paren && !suffix) return `(${s})`
  const sign = v < 0 ? '-' : /^[+\-−]/.test(old) && v > 0 ? '+' : ''
  return `${sign}${s}${suffix}`
}

const line = (location: string, before: string, after: string, basis: string[], choiceIds: string[] = []): ChangeLine => ({
  location,
  before,
  after,
  basis,
  choiceIds,
})
