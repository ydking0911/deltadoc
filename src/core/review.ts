// 7단계 검수 중 숫자 대조 (기획서 v0.2 7절). 수정 목록의 문장마다 숫자가 근거에서 나왔는지 본다.
// 근거는 계산 결과 ID이거나 원인·전망의 출처 문장이다. 출처 문장의 숫자(예: "신작 3종")는 그 글에 그대로 있으면 허용한다.
// 사용자가 고르지 않은 문장이 있는지는 agent/run-report.ts 의 unchosen 이 본다.
import type { ChangeLine } from '../shared/changes'
import type { CalcResult } from './calculate.ts'
import { numbersIn, unmatchedNumbers } from './check-numbers.ts'

export function reviewNumbers(lines: ChangeLine[], calc: CalcResult[]): string[] {
  const ids = new Set(calc.map((c) => c.id))
  const isCalcId = (b: string) => /^[a-z-]+:/.test(b)
  const problems: string[] = []
  for (const line of lines) {
    const calcBasis = line.basis.filter(isCalcId)
    const quotes = line.basis.filter((b) => !isCalcId(b))
    for (const id of calcBasis) if (!ids.has(id)) problems.push(`${line.location}: 계산 결과에 없는 근거 ${id}`)
    // 출처 문장의 숫자도 같은 방식으로 꺼내 값과 단위로 비교한다. 글자 포함으로 보면 "4분기"의 4가 "4종"을 통과시킨다
    const quoted = quotes.flatMap((q) => numbersIn(q))
    for (const n of unmatchedNumbers(line.after, calc, calcBasis)) {
      if (!quoted.some((q) => q.unit === n.unit && Math.abs(q.value) === Math.abs(n.value))) problems.push(`${line.location}: 근거에 없는 숫자 "${n.raw}"`)
    }
  }
  return problems
}
