// 6절 2번 "어떻게 쓸까"의 A(수치와 증감률 모두)·B(방향만) 문장. 코드 템플릿으로 만든다. LLM을 쓰지 않는다.
// 문장마다 근거(basis)에는 그 문장에 쓴 숫자의 계산 결과 ID만 넣는다. 지난 분기 값이 문장에 남으면 검수에서 근거 밖 숫자로 잡힌다.
// 문체는 지난 분기 보고서(합성 fixture)의 "영업수익은 전분기 대비 4.1% 감소한 520,100백만원입니다."를 따른다.
import type { Card, Option } from '../shared/choices'
import type { CalcResult } from './calculate.ts'
import { splitCardId, type Period } from './find-patterns.ts'
import { signedPct, type ReportStyle } from './report-style.ts'
import { num } from './units.ts'

/**
 * 카드 하나의 A·B 문장. name은 보고서에 쓸 항목 이름(항목 맞추기 결과), 없으면 수치 파일 이름에서 괄호를 뺀다.
 * 카드의 근거 ID로 계산 결과를 찾으므로 근거가 모자라면 빈 배열을 돌려준다.
 */
export function wordings(card: Card, calc: CalcResult[], period: Period = '분기', name?: string, style?: ReportStyle): Option[] {
  const base = plain(card, calc, period, name)
  const s = style?.bullets ? noted(card, calc, period, name, style) : undefined
  return s ? [s, ...base] : base
}

/**
 * 개조식 보고서의 증감·연속 문장: "- (QoQ) 매출 -4%", "- 구독 7분기 연속 증가". 금액 단위가 자연스러우면 ", 106억원"을 붙인다.
 * 실제 IR은 금액을 "1,921십억원"으로 쓰지 않아(표에 둔다) 십억원 같은 단위면 금액을 뺀다.
 */
function noted(card: Card, calc: CalcResult[], period: Period, name: string | undefined, style: ReportStyle): Option | undefined {
  const { pattern, item } = splitCardId(card.id)
  const basis = (card.basis ?? []).map((id) => calc.find((c) => c.id === id)).filter((c) => c !== undefined)
  const label = name ?? item.replace(/\([^)]*\)/g, '').trim()
  const amountOf = (v: CalcResult) => (/^(억원|백만원|조원|원)$/.test(v.unit) ? `, ${num(v.value)}${v.unit}` : '')
  const option = (text: string, ids: (CalcResult | undefined)[]) => ({ id: `${card.id}/S`, label: `${style.mark}${text}`, basis: ids.flatMap((c) => (c ? [c.id] : [])) })
  if (pattern === 'streak') {
    const s = basis.find((c) => c.kind === 'streak')
    const last = basis.filter((c) => c.kind === 'value').at(-1)
    if (!s || !last || last.value < 0) return undefined
    const amount = amountOf(last)
    return option(`${label} ${Math.abs(s.value)}${s.unit} 연속 ${s.value > 0 ? '증가' : '감소'}${amount}`, [s, amount ? last : undefined])
  }
  if (pattern !== 'qoq' && pattern !== 'yoy' && pattern !== 'flat') return undefined
  const r = basis.find((c) => c.kind === 'rate')
  const [from, to] = r?.period.split('→') ?? []
  const after = basis.find((c) => c.kind === 'value' && c.period === to)
  const before = basis.find((c) => c.kind === 'value' && c.period === from)
  if (!r || !after) return undefined
  const tag = pattern === 'yoy' || period === '년' ? 'YoY' : 'QoQ'
  // 적자가 이어지면 증감률은 방향이 헷갈린다("-14 → -27"이 "-93%"). 숫자 없이 "적자 확대·축소"로 쓴다. 부호가 바뀐 것은 sign-flip 카드가 다룬다
  if (after.value < 0 || (before && before.value < 0)) return before && before.value < 0 && after.value < 0 ? option(`(${tag}) ${label} 적자 ${after.value < before.value ? '확대' : '축소'}`, []) : undefined
  const amount = amountOf(after)
  const change = pattern === 'flat' ? `${tag === 'YoY' ? '전년' : '전분기'}와 비슷한 수준` : signedPct(r.value, style)
  return option(`(${tag}) ${label} ${change}${amount}`, [pattern === 'flat' ? undefined : r, amount ? after : undefined])
}

function plain(card: Card, calc: CalcResult[], period: Period, name?: string): Option[] {
  const { pattern, item } = splitCardId(card.id)
  const basis = (card.basis ?? []).map((id) => calc.find((c) => c.id === id)).filter((c) => c !== undefined)
  const of = (kind: string) => basis.filter((c) => c.kind === kind)
  const label = name ?? item.replace(/\([^)]*\)/g, '').trim()
  const prev = pattern === 'yoy' || period === '년' ? '전년' : '전분기'
  const topic = `${label}${josa(label, '은', '는')}`
  const A = (text: string, ids: CalcResult[]): Option => ({ id: `${card.id}/A`, label: text, basis: ids.map((c) => c.id) })
  const B = (text: string, ids: CalcResult[]): Option => ({ id: `${card.id}/B`, label: text, basis: ids.map((c) => c.id) })
  // 이익 항목의 음수는 보고서처럼 "395,207백만원 적자"로 쓴다 (검수는 부호 없는 숫자를 절댓값으로 대조한다). 다른 항목은 부호를 그대로 둔다
  const profit = /이익|손익/.test(item)
  const amountOf = (c: CalcResult) => (profit && c.value < 0 ? `${num(-c.value)}${c.unit} 적자` : `${num(c.value)}${c.unit}`)
  const ro = (word: string) => josa(word, '으로', '로')

  switch (pattern) {
    case 'qoq':
    case 'yoy':
    case 'flat': {
      const [r] = of('rate')
      const values = of('value')
      const after = values.find((v) => r && v.period === r.period.split('→')[1])
      const before = values.find((v) => r && v.period === r.period.split('→')[0])
      if (!r || !after || !before) return []
      const amount = amountOf(after)
      if (pattern === 'flat') {
        return [
          A(`${topic} ${amount}${ro(amount)} ${prev}와 비슷한 수준입니다.`, [after]),
          B(`${topic} ${prev}와 비슷한 수준입니다.`, []),
        ]
      }
      const pct = `${pct1(Math.abs(r.value))}%`
      if (before.value < 0 && after.value < 0) {
        const shrink = r.value > 0
        return [
          A(`${topic} ${prev} 대비 적자 폭이 ${pct} ${shrink ? '줄어' : '늘어'} ${amount}입니다.`, [r, after]),
          B(`${topic} ${prev}보다 적자 폭이 ${shrink ? '줄었' : '늘었'}습니다.`, []),
        ]
      }
      const dir = r.value > 0 ? '증가' : '감소'
      return [
        A(`${topic} ${prev} 대비 ${pct} ${dir}한 ${amount}입니다.`, [r, after]),
        B(`${topic} ${prev} 대비 ${dir}했습니다.`, []),
      ]
    }
    case 'sign-flip': {
      const values = of('value')
      const after = values.at(-1)
      if (!after) return []
      const to = after.value < 0 ? '적자' : '흑자'
      return [
        A(`${topic} ${num(Math.abs(after.value))}${after.unit} ${to}로 전환했습니다.`, [after]),
        B(`${topic} ${to}로 전환했습니다.`, []),
      ]
    }
    case 'streak': {
      const [s] = of('streak')
      const last = of('value').at(-1)
      if (!s || !last) return []
      const n = `${Math.abs(s.value)}${s.unit} 연속`
      const dir = s.value > 0 ? '증가' : '감소'
      return [
        A(`${topic} ${n} ${dir}해 ${amountOf(last)}입니다.`, [s, last]),
        B(`${topic} ${n} ${dir}했습니다.`, [s]),
      ]
    }
    case 'margin': {
      const [m0, m1] = of('margin')
      const [pp] = of('margin-pp')
      if (!m0 || !m1 || !pp) return []
      const margin = name ? `${name}률` : m0.item // name은 이익 항목의 보고서 이름 (영업이익 → 영업이익률)
      const t = `${margin}${josa(margin, '은', '는')}`
      const dir = pp.value < 0 ? '하락' : '상승'
      return [
        A(`${t} ${m0.value.toFixed(1)}%에서 ${m1.value.toFixed(1)}%로 ${Math.abs(pp.value).toFixed(1)}%p ${dir}했습니다.`, [m0, m1, pp]),
        B(`${t} ${prev}보다 ${pp.value < 0 ? '낮아' : '높아'}졌습니다.`, []),
      ]
    }
  }
  return []
}

/** 소수 한 자리, 천 단위 쉼표 (1,176.4) */
const pct1 = (v: number) => v.toLocaleString('ko-KR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })

/** 받침이 있으면 a(은, 으로), 없으면 b(는, 로). ㄹ 받침 뒤 '으로'는 '로'. 한글이 아니면(%, 숫자) b */
export function josa(word: string, a: string, b: string): string {
  const ch = word.replace(/\([^)]*\)/g, '').trim().at(-1) ?? ''
  const code = ch.charCodeAt(0) - 0xac00
  if (code < 0 || code > 11171) return b
  const final = code % 28
  if (final === 0) return b
  if (a === '으로' && final === 8) return b // ㄹ
  return a
}

