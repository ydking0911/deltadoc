// LLM 후보의 코드 검사 (기획서 v0.2 7절 "LLM을 쓰는 곳"의 코드 검사 칸). LLM 호출은 adapters/llm 에서 하고, 받은 것을 여기서 거른다.
// 해석 후보: 근거 ID가 계산 결과에 있는지, 숫자가 근거 안에 있는지, 증가·감소 방향이 계산과 맞는지.
// 문장 다듬기: 고른 문장에 없던 숫자나 문장이 붙지 않았는지. 걸리면 다듬기 전 문장을 쓴다.
import type { Option } from '../shared/choices'
import type { CalcResult } from './calculate.ts'
import { missingBasis, numbersIn, unmatchedNumbers } from './check-numbers.ts'

export interface Dropped {
  label: string
  reason: string
}

/** LLM 해석 후보 한 개. basis는 계산 결과 ID */
export interface InterpretationCandidate {
  label: string
  basis: string[]
}

export function checkInterpretations(cardId: string, candidates: InterpretationCandidate[], calc: CalcResult[]): { options: Option[]; dropped: Dropped[] } {
  const options: Option[] = []
  const dropped: Dropped[] = []
  for (const c of candidates) {
    const label = c.label.trim()
    const reason = !label
      ? '빈 문장'
      : c.basis.length === 0
        ? '근거 ID 없음'
        : missingBasis(c.basis, calc).length > 0
          ? `계산 결과에 없는 근거 ${missingBasis(c.basis, calc).join(', ')}`
          : unmatchedNumbers(label, calc, c.basis).length > 0
            ? `근거에 없는 숫자 ${unmatchedNumbers(label, calc, c.basis).map((n) => n.raw).join(', ')}`
            : wrongDirection(label, calc.filter((x) => c.basis.includes(x.id)))
    if (reason) dropped.push({ label, reason })
    else {
      const sources = calc.filter((x) => c.basis.includes(x.id)).flatMap((x) => x.sources)
      options.push({ id: `${cardId}/ai/${options.length + 1}`, label, basis: c.basis, sources, ai: true })
    }
  }
  return { options, dropped }
}

const UP = /증가|늘|상승|높아|개선|확대|커졌/
const DOWN = /감소|줄|하락|낮아|악화|축소|작아/

/**
 * 문장에서 근거 항목 이름 뒤에 처음 나오는 방향 말이 계산의 부호와 다르면 이유를 돌려준다.
 * 항목 이름은 긴 것부터 맞춘다 (영업이익률이 영업이익으로 읽히지 않게). 방향 말이 없으면 보지 않는다.
 * ponytail: 말 순서로만 본다. "A가 줄어 B가 늘었다"는 맞게 읽지만 "B가 늘어난 것은 A가 줄어서다" 같은 도치는 각 이름 뒤 첫 말로 본다
 */
function wrongDirection(text: string, basis: CalcResult[]): string {
  // 근거에 같은 항목의 기간이 여럿이면(연간 +, 전분기 −) 부호도 여럿이다. 그중 하나와 맞으면 통과
  // ponytail: 어느 기간을 말하는지는 안 본다. "결제는 전분기보다 늘었다"도 연간 근거가 같이 있으면 통과한다. 기간 말(전분기·전년)과 근거 기간을 맞추면 막을 수 있다
  const signOf = new Map<string, Set<number>>()
  for (const b of basis) {
    if (b.kind !== 'change' && b.kind !== 'rate' && b.kind !== 'margin-pp') continue
    const s = signOf.get(b.item) ?? new Set<number>()
    signOf.set(b.item, s.add(Math.sign(b.value)))
  }
  const names = [...signOf.keys()].sort((a, b) => b.length - a.length)
  const hits: { at: number; name: string }[] = []
  for (const name of names) {
    for (let i = text.indexOf(name); i >= 0; i = text.indexOf(name, i + name.length)) {
      if (!hits.some((h) => i >= h.at && i < h.at + h.name.length)) hits.push({ at: i, name })
    }
  }
  hits.sort((a, b) => a.at - b.at)
  for (const [k, h] of hits.entries()) {
    const seg = text.slice(h.at + h.name.length, hits[k + 1]?.at ?? text.length)
    const up = seg.search(UP)
    const down = seg.search(DOWN)
    if (up < 0 && down < 0) continue
    const said = down < 0 || (up >= 0 && up < down) ? 1 : -1
    if (!signOf.get(h.name)!.has(said)) return `방향이 계산과 다름 (${h.name} ${said > 0 ? '증가' : '감소'}라고 씀)`
  }
  return ''
}

/**
 * 다듬은 문단 검사. chosen은 사용자가 고른 문장들(이은 순서대로).
 * 다듬은 글의 숫자는 모두 고른 문장에 있어야 하고, 문장 수가 고른 문장 수보다 많으면 고르지 않은 내용이 붙은 것으로 본다.
 */
export function checkPolish(polished: string, chosen: string[]): string[] {
  const problems: string[] = []
  const given = chosen.flatMap((c) => numbersIn(c))
  for (const n of numbersIn(polished)) {
    if (!given.some((g) => g.unit === n.unit && Math.abs(g.value) === Math.abs(n.value) && g.decimals === n.decimals)) problems.push(`고른 문장에 없는 숫자 "${n.raw}"`)
  }
  const sentences = (t: string) => t.split(/(?<=[.!?。])\s+/).filter((s) => s.trim()).length
  if (sentences(polished) > chosen.reduce((a, c) => a + sentences(c), 0)) problems.push('고른 문장보다 문장이 많다')
  return problems
}
