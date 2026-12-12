// 6단계 수정 목록 만들기 (기획서 v0.2 7절). 지난 분기 보고서 마크다운(kordoc parse 결과)에 위치를 붙여 수정 줄을 만든다.
// 위치: b{n} 은 빈 줄로 나눈 n번째 블록(제목·문단), b{n}:r{행}:c{열} 은 표 칸, b{n}:l{k} 는 글머리표 블록의 k번째 줄(빈 글이면 지움),
// b{n}+ 는 n번째 블록 뒤에 새 문단.
// 8단계는 applyLines 로 고친 마크다운을 형식 어댑터(HWPX는 kordoc patch)에 넘긴다.
import { parseNumber } from './parse-number.ts'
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
  let yearly = false

  const latest = periods.at(-1)!
  const years = annual(calc, latest)
  bs.forEach((b, bi) => {
    if (!isTable(b)) return
    const rows = b.split('\n').map(cells)
    const head = rows[0]!
    const at = head.map((h) => periodIndex(h, periods))
    // 이번 기간이 이미 있거나 기간 열이 없으면 건드리지 않는다
    if (!at.some((k) => k >= 0) || at.includes(periods.length - 1)) return
    const body = rows.flatMap((r, ri) => (ri === 0 || /^:?-+:?$/.test(r[0] ?? '') ? [] : [{ r, ri, pair: pairs.find((p) => p.report === r[0]) }]))
    // 맞춘 행이 하나도 없는 표(주요 지표처럼 수치 파일에 없는 표)는 머리도 밀지 않는다
    if (!body.some((x) => x.pair)) return
    const next = at.map((k) => (k >= 0 ? periods[k + 1] : undefined))
    const shifted = next.flatMap((p, c) => (p ? [c] : []))
    const [ca, cb] = shifted.slice(-2).map((c) => next[c]!)
    // 비교 열이 보는 두 기간. YoY는 분기 자료면 지난해 같은 분기, QoQ·전분기 대비는 바로 앞 기간, 그 밖의 "대비"는 민 기간 마지막 둘
    const sameQ = yoyOf(periods)
    const isYoY = (h: string) => /yoy|전년\s*(동기)?\s*(대비|비)/i.test(h)
    // 분기 자료인데 지난해 같은 분기 값이 없으면 YoY를 모른다. 전분기 대비 값을 넣지 않고 "-"로 비운다
    const noYoY = head.map((h, c) => !next[c] && isYoY(h) && !(sameQ && periods.includes(sameQ)))
    const span = (h: string): [string, string] | undefined => {
      if (isYoY(h)) return sameQ && periods.includes(sameQ) ? [sameQ, latest] : undefined
      if (/qoq|전분기\s*(대비|비)/i.test(h)) return periods.length >= 2 ? [periods.at(-2)!, latest] : undefined
      return h.includes('대비') && ca && cb ? [ca, cb] : undefined
    }
    const spans = head.map((h, c) => (next[c] ? undefined : span(h)))
    // 비교 열의 소수 자리: 1% 이상인 칸에서 가장 많은 자리 수(실제 IR은 "10%"로 쓰고 1% 미만만 "0.7%". "5%", "0.4%", "-0.2%" 열은 0자리)
    const places = head.map((_, c) =>
      mode(body.flatMap(({ r }) => {
        const m = r[c]?.match(/^[+\-−]?([\d,]+)(?:\.(\d+))?%$/)
        return m && Number(m[1]!.replace(/,/g, '')) >= 1 ? [m[2]?.length ?? 0] : []
      })),
    )
    // + 부호: 열에 부호 없는 양수(실제 IR의 "10%")가 있으면 붙이지 않는다. 없으면 지난 칸에 부호가 있을 때 붙인다
    const plus = head.map((_, c) => !body.some(({ r }) => /^\d/.test(r[c] ?? '') && /%\w*$/.test(r[c] ?? '')))
    // 음수를 괄호로 쓰는 표(실제 IR의 "(1,917)")면 따라 쓴다
    const paren = rows.some((r) => r.some((x) => /^\([\d,.]+\)$/.test(x)))
    // "적자전환"·"적자지속" 같은 말 표기. 표에 있으면 띄어쓰기까지 따르고, 둘 다 적자인 대비 칸도 말로 쓴다
    const said = rows.flat().find((x) => /^(적자|흑자)\s?(전환|지속)$/.test(x))
    const word = (a: string, b: string) => `${a}${said?.includes(' ') ? ' ' : ''}${b}`

    // 4분기면 표 끝에 연간 열(2023 | 2024 | YoY)을 붙인다. 전년 동기 비교(YoY) 열이 있는 IR 형식 표이고, 수치 파일에 연도 값이 있고, 표에 아직 연도 열이 없을 때만.
    // 새 칸의 소수 자리·단위 글자는 같은 행의 이번 분기 칸, 증감률은 YoY 칸을 따른다
    const yoyCol = spans.findIndex((sp) => sp !== undefined && sp[0] === sameQ && period(latest)?.q !== undefined)
    const addYear = years && yoyCol >= 0 && !head.some((h) => period(h)?.y !== undefined && !period(h)!.q) && body.some(({ pair }) => pair && value(`value:${pair.numbers}:${years[1]}`))
    const n = head.length
    const width = n + (addYear ? 3 : 0)
    const nextX = [...next, ...(addYear ? [years[0], years[1], undefined] : [])]
    const spansX = [...spans, ...(addYear ? [undefined, undefined, years] : [])]
    const placesX = [...places, undefined, undefined, places[yoyCol]]
    const plusX = [...plus, true, true, plus[yoyCol] ?? true]
    // 새 값의 모양(소수 자리, 부호, 단위 글자)은 그 자리의 지난 칸을 따른다. 지난 칸이 "-"처럼 숫자가 없으면 같은 행의 다른 기간 칸을 따른다
    const template = (r: string[], c: number) => {
      const t = c < n ? (r[c] ?? '') : c < n + 2 ? (r[shifted.at(-1)!] ?? '') : (r[yoyCol] ?? '')
      return /\d/.test(t) ? t : (shifted.map((k) => r[k] ?? '').find((x) => /\d/.test(x)) ?? t)
    }

    head.forEach((h, c) => {
      if (!next[c]) return
      const to = relabel(h, next[c]!)
      out.push(line(`b${bi}:r0:c${c}`, h, to, []))
      if (next[c] === cb) renamed = { from: h, to }
    })
    if (addYear) {
      yearly = true
      ;[years[0], years[1], head[yoyCol] ?? 'YoY'].forEach((h, k) => out.push(line(`b${bi}:r0:c${n + k}`, '', h, [])))
      rows.forEach((r, ri) => {
        if (ri > 0 && /^:?-+:?$/.test(r[0] ?? '')) for (let k = 0; k < 3; k++) out.push(line(`b${bi}:r${ri}:c${n + k}`, '', r[0]!, []))
      })
    }
    body.forEach(({ r, ri, pair }) => {
      if (!pair) return // 못 맞춘 행은 그대로 둔다. 지난 값이 남으면 staleValues 가 잡는다
      const margin = calc.some((x) => x.kind === 'margin' && x.item === pair.numbers)
      for (let c = 0; c < width; c++) {
        const cell = r[c] ?? ''
        if (noYoY[c]) {
          if (cell !== '-') out.push(line(`b${bi}:r${ri}:c${c}`, cell, '-', []))
          continue
        }
        const old = template(r, c)
        const sp = spansX[c]
        const id = nextX[c] !== undefined ? `${margin ? 'margin' : 'value'}:${pair.numbers}:${nextX[c]}` : sp ? `${margin ? 'margin-pp' : 'rate'}:${pair.numbers}:${sp[0]}→${sp[1]}` : undefined
        const [b0, b1] = sp ? sp.map((p) => value(`value:${pair.numbers}:${p}`)) : []
        if (said && id?.startsWith('rate:') && b0 && b1 && b0.value < 0 && b1.value < 0) {
          out.push(line(`b${bi}:r${ri}:c${c}`, cell, word('적자', '지속'), [b0.id, b1.id]))
          continue
        }
        const v = id && value(id)
        // 단위 글자는 지난 칸을 따른다 (실제 IR은 "%pt")
        const suffix = v && v.unit.startsWith('%') ? (old.match(/%\w*$/)?.[0] ?? v.unit) : ''
        const d = v && v.kind === 'rate' && placesX[c] !== undefined ? (placesX[c] === 0 && Math.abs(v.value) < 1 ? 1 : placesX[c]) : undefined
        if (v) out.push(line(`b${bi}:r${ri}:c${c}`, cell, format(v.value, old, suffix, paren, d, plusX[c]), [v.id]))
        // 민 열의 그 기간 값이 수치 파일에 없다(빈 칸). 지난 기간 값을 남기지 않고 비운다
        else if (nextX[c] !== undefined && cell !== '') out.push(line(`b${bi}:r${ri}:c${c}`, cell, '', []))
        else if (id?.startsWith('rate:')) {
          // 증감률이 없다(부호가 바뀜, 지난 값 0). 지난 증감률을 남기지 않는다
          const flip = b0 && b1 && Math.sign(b0.value) * Math.sign(b1.value) < 0
          out.push(line(`b${bi}:r${ri}:c${c}`, cell, flip ? word(b1.value < 0 ? '적자' : '흑자', '전환') : '-', flip ? [b0.id, b1.id] : []))
        }
      }
    })
  })

  if (renamed) {
    // 제목은 표 머리 모양("3Q24")이나 "3분기"로 쓴다
    const [a, b] = [period(renamed.from)!, period(renamed.to)!]
    // 전망 제목의 분기는 지난 보고서가 본 다음 분기(= 이번 분기)라 한 분기 더 민다. 해가 바뀌면 연도를 붙인다("4분기 전망" → "2025년 1분기 전망")
    const year = b.y !== undefined ? 2000 + b.y : years ? Number(years[1]) : undefined
    const after = b.q === 4 ? `${year ? `${year + 1}년 ` : ''}1분기` : `${(b.q ?? 0) + 1}분기`
    const quarters = (s: string, outlook: boolean) =>
      s.replace(/(\d{4}년\s*)?([1-4])분기/g, (m, y: string | undefined, q: string) => (outlook && Number(q) === b.q ? after : Number(q) === a.q ? `${y ?? ''}${b.q}분기` : m))
    bs.forEach((blk, bi) => {
      // 제목과 "3분기 증감 분석" 같은 짧은 이름표 문단
      if (!blk.startsWith('#') && !/^[1-4]분기 [^\d.\n]{1,12}$/.test(blk)) return
      let to = blk.replaceAll(renamed!.from, renamed!.to)
      if (a.q && b.q) to = quarters(to, blk.startsWith('#') && blk.includes('전망'))
      // 4분기 보고서 제목은 연간 실적을 함께 쓴다
      if (yearly && blk.startsWith('# ') && !blk.includes('연간')) to = to.replace(/(\d분기) 실적/, '$1 및 연간 실적')
      if (to !== blk) out.push(line(`b${bi}`, blk, to, []))
    })
  }
  return out
}

/** 한 줄 수치의 증감률 자리: "+11% YoY", "-0.9%pt QoQ", "흑자전환 YoY" */
export const FIGURE = /([+\-−]?\d[\d,]*(?:\.\d+)?%(?:pt|p)?|(?:흑자|적자)\s?(?:전환|지속))(\s*)(YoY|QoQ)/g

/**
 * 한 줄 수치 갱신 줄. 표처럼 사용자 선택 없이 들어간다 (숫자만 바뀌고 틀은 지난 보고서 그대로).
 * "총 매출 +11% YoY, +3% QoQ", 부문 제목 아래 "3Q24 +5% YoY, +2% QoQ", "영업이익 3Q24 -11% YoY, -23% QoQ" 같은 문단.
 * 항목은 문단 앞(증감률 앞)에 나온 이름, 없으면 바로 위 제목의 이름. YoY는 지난해 같은 분기, QoQ는 바로 앞 분기.
 * 같은 문단의 기간 이름(3Q24, 3분기)과 "비중은 커머스 61.5%, 서비스 38.5%"의 구성비도 바꾼다.
 * 4분기면 증감률 뒤에 연간 증감률("│ FY24 +10% YoY")을 덧붙인다.
 * 글머리표(- …)는 bulletLines가 본다. ponytail: 지난 보고서에 이미 있는 "│ FY24" 는 아직 안 바꾼다(4분기 → 1분기 보고서). 그때 연다
 */
export function figureLines(markdown: string, calc: CalcResult[], pairs: ItemPair[], periods: string[]): ChangeLine[] {
  return figures(markdown, calc, pairs, periods).auto
}

function figures(markdown: string, calc: CalcResult[], pairs: ItemPair[], periods: string[]) {
  const value = (id: string) => calc.find((c) => c.id === id)
  const out: ChangeLine[] = []
  const [prev, latest] = [periods.at(-2), periods.at(-1)]
  if (!prev || !latest) return { auto: out }
  const yoy = yoyOf(periods)
  const years = annual(calc, latest)
  const bs = blocks(markdown)
  bs.forEach((b, bi) => {
    const pair = figureItem(bs, bi, pairs)
    if (!pair) return
    const basis: string[] = []
    const unknown: string[] = []
    let after = b.replace(FIGURE, (all, old: string, gap: string, kind: string) => {
      const r = rateToken(calc, pair, old, kind === 'YoY' ? yoy : prev, latest, basis)
      if (r === undefined && kind === 'YoY' && !known(calc, pair, yoy)) unknown.push(all)
      return r === undefined ? all : `${r}${gap}${kind}`
    })
    const end = [...after.matchAll(FIGURE)].at(-1)
    if (years && end && !after.includes('FY')) {
      const r = rateToken(calc, pair, '+0%', years[0], years[1], basis)
      const at = end.index! + end[0].length
      if (r) after = `${after.slice(0, at)} │ FY${years[1].slice(-2)} ${r} YoY${after.slice(at)}`
    }
    // 구성비: "비중은 커머스 61.5%, 서비스 38.5%" → 이번 분기 비중. 이름은 하위 항목 이름의 앞부분이면 된다
    after = after.replace(/비중[\s\S]*$/, (list: string) =>
      list.replace(/([^\s,]+)\s+(\d+(?:\.\d+)?)%/g, (m, name: string, old: string) => {
        const v = calc.find((c) => c.kind === 'mix' && c.period === latest && c.item.startsWith(`${pair.numbers}/`) && c.item.split('/')[1]!.startsWith(name))
        if (!v) return m
        basis.push(v.id)
        return `${name} ${format(v.value, `${old}%`, '%')}`
      }),
    )
    // 기간 이름: 지난 보고서의 이번 기간(3Q24, 3분기) → 이번 기간
    const [a, z] = [period(prev)!, period(latest)!]
    after = after.replace(/\b([1-4])Q(\d{2})\b/g, (m) => (m === prev ? latest : m))
    if (a.q && z.q) after = after.replaceAll(`${a.q}분기`, `${z.q}분기`)
    // 지난해 같은 분기 값이 없어 못 바꾼 YoY는 지난 값이다. 묻지 않고 뺀다 ("+7% YoY, +1.8% QoQ" → "+1.8% QoQ")
    for (const u of unknown) after = after.replace(new RegExp(`${escape(u)}(,\\s*)?`), '')
    after = after.replace(/,\s*(│|$)/, ' $1').trimEnd()
    if (after !== b) out.push(line(`b${bi}`, b, after, basis))
  })
  return { auto: out }
}

/** YoY가 보는 기간: 분기 자료는 지난해 같은 분기("4Q24" → "4Q23"), 연간 자료는 바로 앞 해. 연도 없는 분기("4Q")면 없다 */
function yoyOf(periods: string[]): string | undefined {
  const latest = periods.at(-1)
  if (!latest) return undefined
  return period(latest)?.q ? sameQuarterLastYear(latest) : periods.at(-2)
}
/** 그 기간에 항목 값(이익률 항목은 이익률)이 수치 파일에 있나 */
const known = (calc: CalcResult[], pair: ItemPair, at: string | undefined) =>
  at !== undefined && calc.some((c) => (c.kind === 'value' || c.kind === 'margin') && c.item === pair.numbers && c.period === at)

/** bi번째 블록이 한 줄 수치면 그 항목. 이름은 증감률 앞에서 찾고, 없으면 바로 위 제목에서 찾는다 */
function figureItem(bs: string[], bi: number, pairs: ItemPair[]): ItemPair | undefined {
  const b = bs[bi]!
  if (b.startsWith('#') || isTable(b) || BULLET.test(b)) return undefined
  // 증감률 줄("2Q24 +9% YoY")이나 증감률 없이 따로 있는 비중 줄("2분기 매출 비중 : 플랫폼 48%, 콘텐츠 52%")
  const first = b.search(FIGURE) >= 0 ? b.search(FIGURE) : /비중[^%]*\d%/.test(b) ? b.indexOf('비중') : -1
  if (first < 0) return undefined
  const named = (text: string) => {
    const hits = pairs.filter((p) => text.includes(p.report)).sort((x, y) => y.report.length - x.report.length)
    // 가장 긴 이름이 다른 이름을 모두 품을 때만 하나로 본다("영업이익률"은 "영업이익"을 품는다). "영업이익 / 당기순이익" 같은 제목은 모른다
    return hits.length && hits.every((h) => hits[0]!.report.includes(h.report)) ? hits[0] : undefined
  }
  const heading = bs.slice(0, bi).findLast((x) => x.startsWith('#'))
  return named(b.slice(0, first)) ?? (heading ? named(heading) : undefined)
}

/** 증감률 자리 하나("+11%", "-0.9%pt", "흑자전환")를 from → latest 값으로. 이익률 항목은 %p 차이. 못 바꾸면 undefined */
function rateToken(calc: CalcResult[], pair: ItemPair, old: string, from: string | undefined, latest: string, basis: string[]): string | undefined {
  if (!from) return undefined
  const value = (id: string) => calc.find((c) => c.id === id)
  const margin = calc.some((x) => x.kind === 'margin' && x.item === pair.numbers)
  const v = value(`${margin ? 'margin-pp' : 'rate'}:${pair.numbers}:${from}→${latest}`)
  if (v) {
    basis.push(v.id)
    const d = old.match(/\.(\d+)%/)?.[1]?.length ?? 0
    return format(v.value, old, old.match(/%\w*$/)?.[0] ?? '%', false, d === 0 && Math.abs(v.value) < 1 ? 1 : d)
  }
  // 증감률이 없다(부호가 바뀜). 적자전환·흑자전환·적자지속으로 쓴다
  const [b0, b1] = [from, latest].map((p) => value(`value:${pair.numbers}:${p}`))
  if (!b0 || !b1) return undefined
  basis.push(b0.id, b1.id)
  const sp = / /.test(old) ? ' ' : ''
  return b1.value < 0 ? (b0.value < 0 ? `적자${sp}지속` : `적자${sp}전환`) : `흑자${sp}전환`
}

/** 글머리표(- …)·각주(1) …)만 있는 블록. 줄마다 위치 b{n}:l{k} 를 쓴다 */
/** 글머리표·각주 줄의 머리: "- ", DOCX의 "▪ ", "• ", 각주 "1) " */
export const BULLET = /^([-▪•·○■◦]|\d+\))\s+/
export const isLineBlock = (b: string) => !b.startsWith('#') && !isTable(b) && b.split('\n').every((l) => BULLET.test(l))
const MONEY = '조원|십억원|억원|백만원|천원|원'

/**
 * 글머리표·각주 줄.
 * auto: 항목 이름과 숫자만 있는 줄("- 영업이익 48억원, 영업이익률 2.7%(-0.6%pt YoY, -0.9%pt QoQ)")은 숫자만 바꿔 선택 없이 넣는다.
 * cleared: 설명이 섞인 줄·각주는 지난 분기 이야기라 지운다. 이번 분기 설명은 카드에서 고른 글이 그 자리에 들어간다(paragraphLine).
 * 숫자를 바꿔 남기지 않는다("제외 시 영업이익 83억원"을 이번 영업이익으로 바꾸면 뜻이 틀린다)
 */
export function bulletLines(markdown: string, calc: CalcResult[], pairs: ItemPair[], periods: string[]): { auto: ChangeLine[]; cleared: ChangeLine[] } {
  const auto: ChangeLine[] = []
  const cleared: ChangeLine[] = []
  const [prev, latest] = [periods.at(-2), periods.at(-1)]
  if (!prev || !latest || !pairs.length) return { auto, cleared }
  const yoy = yoyOf(periods)
  const value = (id: string) => calc.find((c) => c.id === id)
  const NAME = pairs.map((p) => escape(p.report)).sort((a, b) => b.length - a.length).join('|')
  const byName = (n: string) => pairs.find((p) => p.report === n)!
  const old = lastValues(calc, prev)
  const staleIn = (t: string) => staleTokens(t, old, periods)

  // 바꾼 자리를 뺀 글(rest)도 돌려준다. 남은 지난 값은 rest에서 찾는다 (바꾼 값이 우연히 지난 값과 같아도 걸리지 않게)
  const refresh = (text: string, full: boolean) => {
    const basis: string[] = []
    const unknown: string[] = [] // 지난해 같은 분기 값이 없어 못 바꾼 YoY 숫자. 지난 값이다
    let rest = text
    const dir = /\((YoY|QoQ)\)/.exec(text)?.[1]
    const from = dir === 'YoY' ? yoy : dir === 'QoQ' ? prev : undefined
    let after = text.replace(new RegExp(`(${NAME})(\\s+)([+\\-−]?\\d[\\d,]*(?:\\.\\d+)?)(%(?:pt|p)?|${MONEY})?`, 'g'), (m, name: string, sp: string, num: string, unit = '') => {
      const p = byName(name)
      let to: string | undefined
      if (/^[+\-−]/.test(num) && unit.startsWith('%')) {
        to = rateToken(calc, p, num + unit, from, latest, basis)
        if (to === undefined && dir === 'YoY' && !known(calc, p, yoy)) unknown.push(num + unit)
      }
      else if (full && unit === '%') {
        const v = value(`margin:${p.numbers}:${latest}`)
        if (v) (basis.push(v.id), (to = format(v.value, num, '%')))
      } else if (full && unit && !unit.startsWith('%')) {
        // ponytail: 보고서 단위와 다른 금액 단위(억원 표에 조원 글머리표)는 아직 바꿔 쓰지 않는다
        const v = value(`value:${p.numbers}:${latest}`)
        if (v) (basis.push(v.id), (to = format(v.value, num, unit)))
      }
      if (to === undefined) return m
      rest = rest.replace(m, name)
      return `${name}${sp}${to}`
    })
    if (full)
      after = after.replace(FIGURE, (all, tok: string, gap: string, kind: string, at: number, s: string) => {
        const name = [...s.slice(0, at).matchAll(new RegExp(NAME, 'g'))].at(-1)?.[0]
        const r = name && rateToken(calc, byName(name), tok, kind === 'YoY' ? yoy : prev, latest, basis)
        if (!r && name && kind === 'YoY' && !known(calc, byName(name), yoy)) unknown.push(all)
        if (!r) return all
        rest = rest.replace(all, '')
        return `${r}${gap}${kind}`
      })
    return { after, basis, rest, unknown }
  }
  // 항목 이름·숫자·YoY 같은 표기를 빼고 글자가 남으면 설명이 있는 줄이다
  const plain = (t: string) =>
    !/[가-힣A-Za-z]/.test(
      t
        .replace(BULLET, '')
        .replace(new RegExp(NAME, 'g'), '')
        .replace(new RegExp(`[+\\-−]?\\d[\\d,]*(?:\\.\\d+)?\\s*(%pt|%p|%|${MONEY})?`, 'g'), '')
        .replace(/YoY|QoQ|흑자\s?전환|적자\s?(전환|지속)/g, ''),
    )

  blocks(markdown).forEach((b, bi) => {
    if (!isLineBlock(b)) return
    b.split('\n').forEach((before, k) => {
      const location = `b${bi}:l${k}`
      const full = refresh(before, true)
      if (plain(before) && !staleIn(full.rest).length && !full.unknown.length) {
        if (full.after !== before) auto.push(line(location, before, full.after, full.basis))
        return
      }
      cleared.push(line(location, before, '', []))
    })
  })
  return { auto, cleared }
}

/** 방향 말: 부호가 바뀌면 반대 말로 */
const OPPOSITE: Record<string, string> = { 증가: '감소', 감소: '증가', 상승: '하락', 하락: '상승', 개선: '악화', 악화: '개선' }
const UP = new Set(['증가', '상승', '개선'])
/** 숫자로 확인하지 못하는 판단 말. ponytail: 낱말 목록이라 빠진 말이 있을 수 있다. 놓치는 말이 나오면 더한다 */
const JUDGE = /비슷|유사|소폭|대폭|크게|큰\s?폭|급[증감등락]|유지|개선|악화|증가|감소|상승|하락|확대|축소|늘|줄|호조|부진|최대|최고|최저|사상|전환|지속/

/**
 * 고르지 않은 이야기의 지난 서술 문단. 사용자 선택 없이 들어간다.
 * 문장마다 그 문장 주어(맨 앞 항목 이름)의 증감률("전분기 대비 4.1% 감소한")과 금액("520,100백만원")을 이번 값으로 바꾸고,
 * 방향 말(증가·감소)을 부호에 맞춘다. 그래도 지난 값이 남는 문장은 지운다(이번 분기에 맞지 않는 지난 설명이다).
 * 그 문단에 고른 이야기가 있으면 mergeLines에서 고른 줄이 이긴다
 */
/**
 * 지난 분기의 비교·판단 문장. ④에는 ③으로 다시 만든 것과 사람이 고른 것만 들어간다.
 * 그 밖의 ② 문장 중 이런 말이 있으면 지난 분기 이야기라 지운다("(QoQ) 보수적인 채용 기조 유지", "-709명 YoY").
 * 정의·단위·유의사항처럼 비교가 없는 틀 문장은 남긴다
 */
const CLAIM = new RegExp(`YoY|QoQ|전분기|전년|전기\\s*대비|${JUDGE.source}`, 'i')

/** 글 속 기간 이름을 바꾼다: "3분기" → "4분기", "3Q24" → "4Q24", "2024년 3분기" → "2024년 4분기". 해가 바뀌는데 연도를 모르면 두지 않는다 */
export function renamePeriod(text: string, from: string, to: string): string {
  const [a, b] = [period(from), period(to)]
  if (!a?.q || !b?.q || (b.y === undefined && b.q < a.q)) return text
  const year = (y: string) => (b.y !== undefined ? y.replace(/\d{2}$/, String(b.y).padStart(2, '0')) : y)
  const same = (q: string, y?: string) => Number(q) === a.q && (a.y === undefined || y === undefined || Number(y.slice(-2)) === a.y)
  return text
    .replace(/((?:19|20)\d{2})(년\s*)([1-4])분기/g, (m, y: string, mid: string, q: string) => (same(q, y) ? `${year(y)}${mid}${b.q}분기` : m))
    .replace(/(?<!년\s*|\d)([1-4])분기/g, (m, q: string) => (same(q) ? `${b.q}분기` : m))
    .replace(/(?<![\w])([1-4])Q(\d{2})?(?![\w])/g, (m, q: string, y?: string) => (same(q, y) ? `${b.q}Q${y ? year(y) : ''}` : m))
}

/** 날짜 ("2024. 8. 8", "2024년 8월 8일") */
export const DATE = /(?:19|20)\d{2}\s*[.년/-]\s*\d{1,2}\s*[.월/-]\s*\d{1,2}(?:\s*일)?/
/** 발표일 줄의 근거 꼬리표. 이 줄은 날짜만 빼 두고, 사람이 적은 날짜를 그 자리에 넣는다 */
export const DATE_BASIS = '발표일'
/**
 * 발표일: 날짜가 있는 첫 짧은 글 블록("2024. 8. 8 | Kakao Investor Relations"). 지난 보고서의 날짜라 빼 두고 사람에게 묻는다.
 * ponytail: 첫 하나만 본다. 본문 일정("8. 8 이사회")까지 묻게 되면 질문이 너무 많아진다
 */
export function dateLines(markdown: string): ChangeLine[] {
  const bs = blocks(markdown)
  const i = bs.findIndex((b) => b.length <= 60 && !b.startsWith('#') && !isTable(b) && DATE.test(b))
  return i < 0 ? [] : [{ location: `b${i}`, before: bs[i]!, after: bs[i]!.replace(DATE, '').trim(), basis: [DATE_BASIS], choiceIds: [] }]
}

export function proseLines(markdown: string, calc: CalcResult[], pairs: ItemPair[], periods: string[]): ChangeLine[] {
  const [prev, latest] = [periods.at(-2), periods.at(-1)]
  if (!prev || !latest || !pairs.length) return []
  const yoy = yoyOf(periods)
  const old = lastValues(calc, prev)
  const value = (id: string) => calc.find((c) => c.id === id)
  const NAME = new RegExp(pairs.map((p) => escape(p.report)).sort((a, b) => b.length - a.length).join('|'), 'g')
  const out: ChangeLine[] = []
  const bs = blocks(markdown)
  bs.forEach((b, bi) => {
    if (b.startsWith('#') || b.startsWith('```') || b.startsWith('**') || isTable(b) || isLineBlock(b) || figureItem(bs, bi, pairs)) return
    if (!staleTokens(b, old, periods).length && !CLAIM.test(b)) return
    const basis: string[] = []
    const kept = b.split(/(?<=[.。])\s+/).flatMap((s) => {
      if (!staleTokens(s, old, periods).length) return CLAIM.test(s) ? [] : [s]
      // 숫자는 그 앞에 나온 항목의 값이다("영업수익은 …, 영업이익은 …"). 문장을 항목 이름 자리에서 나눈다
      const cuts = [...s.matchAll(NAME)].map((m) => m.index)
      if (!cuts.length) return []
      const used: string[] = []
      let rest = s.slice(0, cuts[0])
      let wrong = false
      const parts = cuts.map((c, i) => {
        const part = s.slice(c, cuts[i + 1])
        const p = pairs.find((x) => x.report === part.match(NAME)![0])!
        let left = part
        const after = part
          .replace(/(전분기|전기|전년\s?동기|전년)(\s*대비\s*)(\d[\d,]*(?:\.\d+)?)%(\s*)(증가|감소|상승|하락|개선|악화)/g, (m, base: string, mid: string, num: string, sp: string, word: string) => {
            const v = value(`rate:${p.numbers}:${/전년/.test(base) ? yoy : prev}→${latest}`)
            if (!v) return m
            used.push(v.id)
            left = left.replace(m, '')
            return `${base}${mid}${format(Math.abs(v.value), num, '%')}${sp}${UP.has(word) === v.value >= 0 ? word : OPPOSITE[word]}`
          })
          .replace(new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)(\\s*)(${MONEY})`, 'g'), (m, num: string, sp: string, unit: string) => {
            // 그 항목의 지난 값과 같은 금액만 바꾼다. 다른 기간 값이나 단위가 다른 금액은 무엇인지 몰라 문장을 지운다
            const [was, v] = [prev, latest].map((at) => value(`value:${p.numbers}:${at}`))
            if (!was || !v || v.value < 0 || round(Math.abs(was.value), num.split('.')[1]?.length ?? 0) !== parseNumber(num)) return ((wrong = true), m)
            used.push(v.id)
            left = left.replace(m, '')
            return `${format(v.value, num, '')}${sp}${unit}`
          })
        rest += left
        return after
      })
      // 바꾼 자리 밖에 판단 말이 남으면 숫자만 바꾼 문장이 틀린다("23,300백만원으로 전분기와 비슷한 수준"). 지운다
      if (wrong || staleTokens(rest, old, periods).length || JUDGE.test(rest)) return []
      // 숫자가 이번 기간 값이 됐으니 문장의 기간 이름도 이번 기간으로 ("3분기 영업수익은 …")
      const after = renamePeriod(s.slice(0, cuts[0]) + parts.join(''), prev, latest)
      basis.push(...used)
      return [after]
    })
    const after = kept.join(' ')
    if (after !== b) out.push(line(`b${bi}`, b, after, [...new Set(basis)]))
  })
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
  // 한 줄 수치("영업이익 3Q24 -11% YoY, …")는 figureLines가 고치므로 카드 문장은 그 뒤에 새 문단으로 넣는다
  const figure = (i: number) => figureItem(bs, i, pairs) !== undefined
  for (const name of names) {
    const at = bs.findIndex((b, i) => startsWithTopic(b, name) && !figure(i))
    if (at >= 0) return line(`b${at}`, bs[at]!, after, basis, choiceIds)
  }
  const fig = bs.findIndex((_, i) => names.includes(figureItem(bs, i, pairs)?.report ?? ''))
  if (fig >= 0) return line(`b${fig}+${report}`, '', after, basis, choiceIds)
  // 그 항목을 말하던 지난 분기 설명 줄(글머리표) 뒤. 설명 줄은 지워지므로(bulletLines) 새 글이 그 자리를 대신한다
  const longer = pairs.map((p) => p.report).filter((n) => n !== report && n.includes(report))
  const said = bs.findIndex((b) => isLineBlock(b) && longer.reduce((t, n) => t.replaceAll(n, ''), b).includes(report))
  if (said >= 0) return line(`b${said}+${report}`, '', after, basis, choiceIds)
  const topics = pairs.map((p) => p.report)
  const last = bs.findLastIndex((b) => topics.some((t) => startsWithTopic(b, t)))
  // 새 문단 위치에 항목 이름을 붙인다. 같은 항목(급변·이익률)은 한 문단으로 합치고, 다른 항목은 따로 넣는다
  return line(`b${last >= 0 ? last : bs.length - 1}+${report}`, '', after, basis, choiceIds)
}

/** 같은 칸에 둘째 문장을 잇는다. 둘 다 같은 글머리표로 시작하면 표를 한 번만 쓰고 쉼표로 잇는다 ("▪ A, B") */
function joinLine(a: string, b: string): string {
  const mark = /^[▪•·◦‣\-–]\s*/.exec(b)?.[0]
  return mark && a.startsWith(mark.trim()) ? `${a}, ${b.slice(mark.length)}` : `${a} ${b}`
}

/** 같은 위치의 줄을 하나로 합친다 (영업이익 급변 카드와 이익률 카드가 같은 문단을 고칠 때) */
export function mergeLines(lines: ChangeLine[]): ChangeLine[] {
  const by = new Map<string, ChangeLine>()
  for (const l of lines) {
    const prev = by.get(l.location)
    // 사용자가 고른 줄은 같은 자리의 자동 줄(proseLines 같은 숫자만 바꾼 지난 문단)을 덮는다
    if (prev && !prev.choiceIds.length && l.choiceIds.length) {
      by.set(l.location, l)
      continue
    }
    by.set(
      l.location,
      prev
        ? { ...prev, after: joinLine(prev.after, l.after), basis: [...new Set([...prev.basis, ...l.basis])], choiceIds: [...new Set([...prev.choiceIds, ...l.choiceIds])] }
        : l,
    )
  }
  return [...by.values()]
}

/** 수정 줄을 마크다운에 반영한다. 지난 글이 위치의 글과 다르면 멈춘다 (엉뚱한 자리를 고치지 않게) */
/** 차트 데이터 표: 행이 기간, 열이 항목인 표(kordoc이 DOCX 차트를 읽은 모양 "| 항목 | 콘텐츠 | 플랫폼 | 합계 |" + "| 2Q23 | 1054 | ..."). 첫 열이 모두 기간이다 */
export function isChartData(b: string): boolean {
  if (!isTable(b)) return false
  const rows = b.split('\n').map(cells).filter((r) => !/^:?-+:?$/.test(r[0] ?? ''))
  return rows.length > 2 && rows.slice(1).every((r) => period(r[0] ?? '') !== undefined) && rows[0]!.slice(1).every((h) => period(h) === undefined)
}
/**
 * 차트 데이터 갱신 줄. 사용자 선택 없이 들어간다.
 * 차트 열은 이름이 아니라 값으로 수치 파일 항목을 찾는다: 겹치는 기간의 지난 값이 모두 같은(반올림 차이까지) 항목이 하나뿐이면 그 항목이다.
 * 차트 이름은 줄여 쓰고("플랫폼"), 같은 이름이 다른 뜻이고("종속회사" 영업이익 / 인원), 합계 열이 보인 항목의 합이 아닐 때가 있어서다.
 * 행(기간)을 한 기간 밀고, 찾은 열은 그 기간 값으로, 못 찾은 열은 지난 값을 그 기간 자리로 옮기고 이번 기간은 비운다.
 */
export function chartLines(markdown: string, calc: CalcResult[], periods: string[]): ChangeLine[] {
  const out: ChangeLine[] = []
  const series = new Map<string, Map<string, CalcResult>>()
  for (const c of calc) if (c.kind === 'value' || c.kind === 'margin') (series.get(c.item) ?? series.set(c.item, new Map()).get(c.item)!).set(c.period, c)
  blocks(markdown).forEach((b, bi) => {
    if (!isChartData(b)) return
    const rows = b.split('\n').map(cells)
    const body = rows.flatMap((r, ri) => (ri === 0 || /^:?-+:?$/.test(r[0] ?? '') ? [] : [{ r, ri, k: periodIndex(r[0]!, periods) }]))
    // 기간을 모르거나 이번 기간이 이미 있으면 두고, 한 기간씩 민다
    if (body.some((x) => x.k < 0) || body.some((x) => x.k === periods.length - 1)) return
    const old = new Map(body.map((x) => [periods[x.k]!, x.r]))
    rows[0]!.forEach((_, c) => {
      if (c === 0) return
      const num = (t = '') => (/^\(?[+\-−]?[\d,]+(\.\d+)?\)?$/.test(t.trim()) ? (parseNumber(t) ?? undefined) : undefined)
      const places = Math.max(0, ...body.map(({ r }) => r[c]?.match(/\.(\d+)/)?.[1]?.length ?? 0))
      const tol = 10 ** -places
      const found = [...series.values()].filter((m) => {
        const both = body.filter(({ r, k }) => num(r[c]) !== undefined && m.has(periods[k]!))
        return both.length >= 2 && both.every(({ r, k }) => Math.abs(num(r[c])! - m.get(periods[k]!)!.value) <= tol + 1e-9)
      })
      const m = found.length === 1 ? found[0] : undefined
      const shape = body.find(({ r }) => r[c]?.includes('.'))?.r[c] ?? body.at(-1)!.r[c] ?? ''
      body.forEach(({ r, ri, k }) => {
        const to = periods[k + 1]!
        const v = m?.get(to)
        // 차트 값은 쉼표 없이 쓴다(차트 캐시 모양)
        const after = v ? format(v.value, shape, '', false, places).replace(/,/g, '') : (old.get(to)?.[c] ?? '')
        // 값이 우연히 같아도 계산 값이면 줄을 남긴다(근거가 있어야 검수가 지난 값으로 보지 않는다)
        if (after === (r[c] ?? '') && !v) return
        // 근거: 계산 값. 차트 칸은 단위 글자(%)를 쓰지 않아 그 값을 인용으로 함께 둔다. 못 찾은 열은 지난 보고서의 그 기간 칸
        const basis = v ? [v.id, ...(v.unit.startsWith('%') ? [`${v.item} ${to} ${after} (차트 칸, 단위 ${v.unit} 생략)`] : [])] : after ? [`지난 보고서 ${to} 칸 ${after}`] : []
        out.push(line(`b${bi}:r${ri}:c${c}`, r[c] ?? '', after, basis))
      })
    })
    body.forEach(({ r, ri, k }) => out.push(line(`b${bi}:r${ri}:c0`, r[0]!, relabel(r[0]!, periods[k + 1]!), [])))
  })
  return out
}

export function applyLines(markdown: string, lines: ChangeLine[]): string {
  const bs = blocks(markdown)
  const inserts = new Map<number, string[]>()
  const rowsOf = new Map<number, string[]>() // 줄 단위 수정. 지운 줄(빈 글)은 끝에 빼서 뒤 줄 번호가 밀리지 않게 한다
  for (const l of lines) {
    const m = /^b(\d+)(?::r(\d+):c(\d+)|:l(\d+)|(\+.*))?$/.exec(l.location)
    const bi = Number(m?.[1])
    if (!m || bs[bi] === undefined) throw new Error(`${l.location}: 보고서에 없는 위치`)
    if (m[4]) {
      const rows = rowsOf.get(bi) ?? bs[bi]!.split('\n')
      if (rows[Number(m[4])] !== l.before) throw new Error(`${l.location}: 지난 글이 다르다`)
      rows[Number(m[4])] = l.after
      rowsOf.set(bi, rows)
    } else if (m[5]) {
      inserts.set(bi, [...(inserts.get(bi) ?? []), l.after])
    } else if (m[2]) {
      const rows = bs[bi]!.split('\n')
      const r = Number(m[2])
      const cs = cells(rows[r] ?? '')
      if ((cs[Number(m[3])] ?? '') !== l.before) throw new Error(`${l.location}: 지난 글이 다르다`) // 새 열(연간 열) 칸은 빈 글
      cs[Number(m[3])] = l.after
      rows[r] = `| ${cs.join(' | ')} |`
      bs[bi] = rows.join('\n')
    } else {
      if (bs[bi] !== l.before) throw new Error(`${l.location}: 지난 글이 다르다`)
      bs[bi] = l.after
    }
  }
  for (const [bi, rows] of rowsOf) bs[bi] = rows.filter(Boolean).join('\n')
  return `${bs.flatMap((b, i) => [...(b ? [b] : []), ...(inserts.get(i) ?? [])]).join('\n\n')}\n`
}

/**
 * 9단계 결과 확인: 저장한 파일을 다시 읽은 것(got)이 기대한 결과(expected = applyLines)와 블록·표 칸까지 같은지 본다.
 * 고친 곳이 다른 칸에 들어가거나, 고르지 않은 곳이 바뀌어도 잡는다. 띄어쓰기 수와 표 구분 줄 모양(|---| 와 | --- |)은 보지 않는다
 */
/**
 * 그래프 블록을 형식과 상관없는 모양으로: md의 \`\`\`chart 는 DOCX에서 차트 머리("**차트 (세로 막대형)**") + 데이터 표가 된다.
 * 둘 다 "**차트**" + 표(행이 기간, 열이 계열)로 맞춘다
 */
function asChart(b: string): string[] {
  if (/^\*\*차트 \(.*\)\*\*$/.test(b)) return ['**차트**']
  if (!b.startsWith('```chart')) return [b]
  const spec = JSON.parse(b.replace(/^```chart\n/, '').replace(/\n```$/, '')) as { series: { name: string; points: { label: string; value: number }[] }[] }
  const rows = (spec.series[0]?.points ?? []).map((p, k) => [p.label, ...spec.series.map((x) => String(x.points[k]?.value ?? ''))])
  return ['**차트**', [['항목', ...spec.series.map((x) => x.name)], ['---', ...spec.series.map(() => '---')], ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n')]
}

export function compareReports(expected: string, got: string): string[] {
  const norm = (b: string) =>
    b.startsWith('|')
      ? b.split('\n').filter((r) => !/^\|[\s:|-]+\|$/.test(r.trim())).map((r) => cells(r).map(squash))
      : squash(b)
  const [e, g] = [blocks(expected).flatMap(asChart), blocks(got).flatMap(asChart)]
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
  const old = lastValues(calc, last)
  const touched = new Set(lines.map((l) => l.location))
  const problems: string[] = []
  const check = (loc: string, text: string) => {
    if (!touched.has(loc)) problems.push(...staleTokens(text, old, labels).map((p) => `${loc}: ${p}`))
  }
  blocks(markdown).forEach((b, bi) => {
    if (b.startsWith('#')) return
    if (isLineBlock(b)) return touched.has(`b${bi}`) || b.split('\n').forEach((l, k) => check(`b${bi}:l${k}`, l))
    if (!isTable(b)) return check(`b${bi}`, b)
    b.split('\n').forEach((row, ri) => {
      if (ri === 0) return
      cells(row).forEach((cell, c) => c > 0 && check(`b${bi}:r${ri}:c${c}`, cell))
    })
  })
  return problems
}

/** 지난 기간(last)의 값·이익률·비중과 last로 끝나는 증감률 */
const lastValues = (calc: CalcResult[], last: string) =>
  calc.filter(
    (c) => ((c.kind === 'value' || c.kind === 'margin' || c.kind === 'mix') && c.period === last) || ((c.kind === 'rate' || c.kind === 'margin-pp') && c.period.endsWith(`→${last}`)),
  )
/** 글 안의 지난 값. 단위(%, %p, 없음)와 적힌 자릿수로 대조한다 */
const staleTokens = (text: string, old: CalcResult[], labels: string[]) =>
  numbersIn(text, labels).flatMap((n) => {
    const hit = old.find((c) => (c.unit === '%' || c.unit === '%p' ? c.unit : '') === n.unit && round(Math.abs(c.value), n.decimals) === Math.abs(n.value))
    return hit ? [`지난 값 "${n.raw}"가 남아 있다 (${hit.id})`] : []
  })

export const isTable = (b: string) => b.startsWith('|')
const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((c) => c.trim())
/** 표 머리·기간 이름 읽기. "3분기" = "3Q" = {q: 3}, "3Q24" = "3Q 2024" = {q: 3, y: 24}, "2024" = "2024년" = {y: 24} */
const HEAD_Q = /^([1-4])\s*(Q|분기)\s*'?(\d{4}|\d{2})?$/i
const HEAD_Y = /^((?:19|20)\d{2})\s*년?$/
export function period(s: string): { q?: number; y?: number } | undefined {
  const t = s.trim()
  const q = HEAD_Q.exec(t)
  if (q) return { q: Number(q[1]), ...(q[3] ? { y: Number(q[3].slice(-2)) } : {}) }
  const y = HEAD_Y.exec(t)
  return y ? { y: Number(y[1]!.slice(-2)) } : undefined
}
/** 표 머리가 수치 파일 기간 몇 번째인가. 연도가 한쪽에만 있으면 맞추지 않는다(한 해 자료의 "3분기"와 "3Q24"는 서로 모른다) */
export function periodIndex(h: string, periods: string[]): number {
  const a = period(h)
  if (!a) return -1
  return periods.findIndex((p) => {
    const b = period(p)
    return b !== undefined && a.q === b.q && a.y === b.y
  })
}
/**
 * 수치 파일의 기간 이름을 시간 순으로. 항목마다 빈 기간이 다를 수 있어 모든 항목의 기간을 모은다(첫 항목만 보면 그 항목의 빈 기간이 통째로 빠진다).
 * 연도가 없는 이름("3Q", "4Q", "1Q")은 해를 넘으면 순서를 몰라 기간이 가장 많은 항목의 순서를 쓴다
 */
export function periodsOf(items: { periods: { label: string }[] }[]): string[] {
  const labels = [...new Set(items.flatMap((s) => s.periods.map((p) => p.label)))]
  const key = (l: string) => ((p) => (p?.y === undefined ? NaN : p.y * 10 + (p.q ?? 0)))(period(l))
  if (labels.every((l) => !Number.isNaN(key(l)))) return labels.sort((a, b) => key(a) - key(b))
  return items.reduce<{ label: string }[]>((a, s) => (s.periods.length > a.length ? s.periods : a), []).map((p) => p.label)
}
/** 머리 글자의 모양을 지키며 기간만 바꾼다: "3분기" → "4분기", "3Q23" → "4Q23", "2023" → "2024" */
function relabel(h: string, to: string): string {
  const b = period(to)!
  return h.trim().replace(HEAD_Q, (_, __, mid: string, y?: string) => `${b.q}${mid}${y ? String(b.y).padStart(2, '0').padStart(y.length, '20') : ''}`).replace(HEAD_Y, (m, y: string) => m.replace(y, `20${String(b.y).padStart(2, '0')}`))
}
/** 4분기 보고서의 연간 비교 기간(["2023", "2024"]). 이번 기간이 4분기이고 수치 파일에 연도 값이 있을 때만 */
function annual(calc: CalcResult[], latest: string): [string, string] | undefined {
  const p = period(latest)
  if (p?.q !== 4) return undefined
  const m = calc.map((c) => /^(\d{4})→(\d{4})$/.exec(c.period)).find((x) => x && (p.y === undefined || Number(x[2]!.slice(-2)) === p.y))
  return m ? [m[1]!, m[2]!] : undefined
}
/** "4Q24" → "4Q23". 연도 없는 분기·연도면 없다 */
function sameQuarterLastYear(label: string): string | undefined {
  const p = period(label)
  return p?.q && p.y !== undefined ? `${p.q}Q${String(p.y - 1).padStart(2, '0')}` : undefined
}
const mode = (xs: number[]) => {
  const n = new Map<number, number>()
  xs.forEach((x) => n.set(x, (n.get(x) ?? 0) + 1))
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
}
const text = (p: Picked) => ('option' in p ? p.option.label : p.written)
const round = (v: number, d: number) => Number(v.toFixed(d))
/** "영업이익은 …", "영업이익이 …" 처럼 항목이 주어인 문단. "영업이익률은"은 영업이익 문단이 아니다 */
const startsWithTopic = (b: string, name: string) => !b.startsWith('#') && !isTable(b) && new RegExp(`^${escape(name)}(은|는|이|가|도|의|\\s)`).test(b)
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 지난 칸의 모양(소수 자리, +부호)과 표의 음수 표기(괄호)를 따라 쓴다. suffix는 %, %p 같은 단위 글자. ponytail: △ 표기는 아직 모른다 */
function format(v: number, old: string, suffix: string, paren = false, places?: number, plus = true): string {
  const d = places ?? old.match(/\.(\d+)/)?.[1]?.length ?? 0
  // 천 단위 쉼표는 지난 칸을 따른다: 쉼표 없이 네 자리 이상이면(차트 데이터 "1054") 쓰지 않는다
  const s = Math.abs(v).toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: !/\d{4}/.test(old) })
  if (v < 0 && paren && !suffix) return `(${s})`
  const sign = v < 0 ? '-' : plus && /^[+\-−]/.test(old) && v > 0 ? '+' : ''
  return `${sign}${s}${suffix}`
}

const line = (location: string, before: string, after: string, basis: string[], choiceIds: string[] = []): ChangeLine => ({
  location,
  before,
  after,
  basis,
  choiceIds,
})
