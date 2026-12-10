// 문장의 숫자를 계산 결과와 대조한다 (기획서 v0.2 7절 "틀린 숫자를 막는 방법"). 검수(7단계)의 핵심이다.
// 문장에 적힌 자릿수로 반올림해 같으면 맞다. 부호(+, -)를 적었으면 부호도 같아야 한다.
// 기간 이름(3Q, 2024, 3분기)은 숫자로 보지 않는다. "3분기 연속"의 3은 연속 횟수로 대조한다.
import type { CalcResult } from './calculate.ts'

export interface NumberToken {
  raw: string
  value: number // 부호를 붙인 값
  decimals: number
  signed: boolean // 문장에 +, - 를 적었나
  unit: '' | '%' | '%p' | 'streak'
}

const NUMBER = /([+\-−]?)(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(%p|%|분기 연속|년 연속|분기|년)?/g

/** 문장에서 대조할 숫자를 꺼낸다. labels는 기간 이름('3Q', '2024')이다 */
export function numbersIn(text: string, labels: string[] = []): NumberToken[] {
  // 제목의 절 번호("## 6. 전망")와 회계연도 이름("FY24")은 숫자가 아니다
  let t = text.replace(/^(#+\s*)\d+(?:\.\d+)*\.?\s/, '$1').replace(/\bFY\s?\d{2,4}\b/g, ' ')
  for (const l of [...labels].sort((a, b) => b.length - a.length)) {
    t = t.replace(new RegExp(`(?<![\\d,.])${escape(l)}(?![\\d,.])`, 'g'), ' ')
  }
  const out: NumberToken[] = []
  for (const m of t.matchAll(NUMBER)) {
    const [raw, sign, int, frac, tail] = m
    if (tail === '분기' || tail === '년') continue // "3분기 실적", "2024년": 기간 이름
    const abs = Number(`${int!.replace(/,/g, '')}${frac ? `.${frac}` : ''}`)
    out.push({
      raw: raw.trim(),
      value: sign === '-' || sign === '−' ? -abs : abs,
      decimals: frac?.length ?? 0,
      signed: sign !== '',
      unit: tail === '%' || tail === '%p' ? tail : tail ? 'streak' : '',
    })
  }
  return out
}

/**
 * 계산 결과에서 찾지 못한 숫자들. 빈 배열이면 문장의 숫자가 모두 계산 결과에서 왔다.
 * basis(계산 결과 ID)를 주면 그 안에서만 찾는다. 다른 항목에 우연히 같은 값이 있어도 통과시키지 않기 위해서다.
 */
export function unmatchedNumbers(text: string, calc: CalcResult[], basis?: string[]): NumberToken[] {
  const labels = [...new Set(calc.flatMap((c) => c.period.split('→')))]
  const allowed = basis ? calc.filter((c) => basis.includes(c.id)) : calc
  return numbersIn(text, labels).filter((n) => !allowed.some((c) => matches(n, c)))
}

/** 계산 결과에 없는 근거 ID. 근거가 가리키는 계산이 실제로 있어야 한다 */
export function missingBasis(basis: string[], calc: CalcResult[]): string[] {
  const ids = new Set(calc.map((c) => c.id))
  return basis.filter((id) => !ids.has(id))
}

function matches(n: NumberToken, c: CalcResult): boolean {
  const unitOk =
    n.unit === 'streak' ? c.kind === 'streak'
    : n.unit === '%p' ? c.unit === '%p'
    : n.unit === '%' ? c.unit === '%'
    : c.unit !== '%' && c.unit !== '%p' && c.kind !== 'streak'
  if (!unitOk) return false
  const v = n.unit === 'streak' ? Math.abs(c.value) : c.value
  const same = round(Math.abs(v), n.decimals) === Math.abs(n.value)
  return same && (!n.signed || Math.sign(v) === Math.sign(n.value))
}

const round = (v: number, d: number) => Number(v.toFixed(d))
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
