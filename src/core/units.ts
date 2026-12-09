// 보고서 단위로 바꿔 쓰기. 수치 파일은 백만원인데 실제 IR 보고서는 십억원·억원·조원으로 쓴다 (기획서 v0.2 7절 실제 자료 확인).
// 계산 전에 입력 값을 보고서 단위로 나눠 두면 카드 제목, A·B 문장, 해석, 표, 검수가 모두 같은 단위로 맞는다.
// 출처(sources)는 원본 셀 글자 그대로 둔다. 사용자는 원본 셀을 보고 확인한다.
import type { InterpretInput } from './interpret.ts'

/** 1 단위가 몇 원인가 */
const WON: Record<string, number> = { 원: 1, 천원: 1e3, 백만원: 1e6, 십억원: 1e9, 억원: 1e8, 조원: 1e12 }

/** 보고서의 "(단위: 십억원)"에서 단위를 꺼낸다. 띄어쓰기는 뺀다("억 원" → "억원"). 모르는 단위면 undefined */
export function reportUnit(markdown: string): string | undefined {
  const u = markdown.match(/단위\s*[:：]\s*([^,)\n]+)/)?.[1]?.replace(/\s+/g, '')
  return u && u in WON ? u : undefined
}

/** 값이 금액 단위(from)인 항목을 to 단위로 바꾼다. 단위를 모르면 그대로 둔다 */
export function scaleInput(input: InterpretInput, to: string): InterpretInput {
  const scale = (unit: string) => (unit in WON && to in WON ? WON[unit]! / WON[to]! : 1)
  return {
    ...input,
    items: input.items.map((s) => {
      const k = scale(s.unit)
      if (k === 1 || s.extra) return s // 주요 지표 표는 행에 적힌 단위로 쓴다
      const p = <T extends { value: number }>(x: T): T => ({ ...x, value: x.value * k })
      return {
        ...s,
        unit: to,
        periods: s.periods.map(p),
        ...(s.yoy ? { yoy: { before: p(s.yoy.before), after: p(s.yoy.after) } } : {}),
        ...(s.lastYear ? { lastYear: s.lastYear.map(p) } : {}),
      }
    }),
  }
}

/**
 * 문장·카드에 쓰는 금액. 100 이상이면 정수, 그보다 작으면 소수 한 자리 (단위를 키우면 생기는 1,953.343 같은 자리를 자른다).
 * 검수는 문장에 적힌 자릿수로 반올림해 대조하므로 이 규칙과 맞는다.
 */
export function num(v: number): string {
  return v.toLocaleString('ko-KR', { maximumFractionDigits: Math.abs(v) >= 100 || Number.isInteger(v) ? 0 : 1 })
}
