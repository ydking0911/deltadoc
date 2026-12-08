// 실제 공시 수치(data/, 커밋 안 함)로 패턴 카드와 해석 후보를 만들어 data/.preview/cards.json 에 쓴다.
// 실행: npm run preview:data -- [kakao|kia|hanbit]   (기본 kakao, hanbit은 저장소의 합성 수치)
// 쓰기 전에 모든 원본 위치가 실제 셀을 가리키고 글자가 같은지 확인한다. 어긋나면 멈춘다.
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { calculate } from '../src/core/calculate.ts'
import { missingBasis, unmatchedNumbers } from '../src/core/check-numbers.ts'
import { findPatterns } from '../src/core/find-patterns.ts'
import { interpret } from '../src/core/interpret.ts'
import { reviewNumbers } from '../src/core/review.ts'
import { wordings } from '../src/core/wordings.ts'
import type { SourceRef } from '../src/shared/sources.ts'
import { hanbit, kakao, kia, thresholds } from './real-data.ts'

const which = process.argv[2] ?? 'kakao'
const { file, sheet, input } = which === 'kia' ? await kia() : which === 'hanbit' ? await hanbit() : await kakao()
const cards = findPatterns(input, thresholds)
const options = interpret(cards, input)

// 원본 위치 확인: 시트 이름이 맞고, 그 셀이 있고, 글자가 같아야 한다
const refs: SourceRef[] = [
  ...cards.flatMap((c) => c.chart.series.flatMap((s) => s.points.flatMap((p) => p.sources))),
  ...Object.values(options).flat().flatMap((o) => [...(o.sources ?? []), ...(o.chart?.series.flatMap((s) => s.points.flatMap((p) => p.sources)) ?? [])]),
]
const byAddr = new Map(sheet.cells.map((c) => [`${sheet.name}!${c.address}`, c.text]))
const bad = refs.filter((r) => byAddr.get(r.at) !== r.text)
if (bad.length) throw new Error(`원본과 다른 위치 ${bad.length}개: ${bad.slice(0, 3).map((r) => r.at).join(', ')}`)

// 숫자 대조: 카드 제목, 계산식, 해석 문장의 모든 숫자가 계산 결과에 있어야 한다 ('기준:' 줄은 설정값이라 뺀다)
const calc = calculate(input)
// 각 문장은 자기 근거(basis) 안의 계산 결과로만 대조한다
const texts: [string, string[]][] = [
  ...cards.flatMap((c) => [c.title, ...c.evidence.filter((e) => !e.startsWith('기준:'))].map((t): [string, string[]] => [t, c.basis ?? []])),
  ...Object.values(options).flat().map((o): [string, string[]] => [o.label, o.basis ?? []]),
]
const noBasis = texts.flatMap(([, b]) => missingBasis(b, calc))
if (noBasis.length) throw new Error(`계산 결과에 없는 근거 ID: ${noBasis.join(', ')}`)
const wrong = texts.flatMap(([t, b]) => unmatchedNumbers(t, calc, b).map((n) => `"${n.raw}" in ${t}`))
if (wrong.length) throw new Error(`계산 결과에 없는 숫자 ${wrong.length}개:\n${wrong.join('\n')}`)

// 표현 A·B: 모든 카드에 나와야 하고, 해석 문장과 함께 수정 줄로 만들어 검수(숫자 대조)를 통과해야 한다
const words = Object.fromEntries(cards.map((c) => [c.id, wordings(c, calc, input.period)]))
const noWords = cards.filter((c) => words[c.id]!.length !== 2)
if (noWords.length) throw new Error(`표현 A·B가 없는 카드: ${noWords.map((c) => c.id).join(', ')}`)
const lines = [...Object.values(words).flat(), ...Object.values(options).flat()].map((o) => ({
  location: o.id, before: '', after: o.label, basis: o.basis ?? [], choiceIds: [o.id],
}))
const problems = reviewNumbers(lines, calc)
if (problems.length) throw new Error(`검수 실패 ${problems.length}개:\n${problems.join('\n')}`)

const dir = path.join(path.resolve(import.meta.dirname, '..'), 'data/.preview')
await mkdir(dir, { recursive: true })
await writeFile(path.join(dir, 'cards.json'), JSON.stringify({ file, sheet, cards, options, words }))
console.log(`${file}: 카드 ${cards.length}개, 해석 ${Object.values(options).flat().length}개, 원본 위치 ${refs.length}개, 문장 ${texts.length}개의 숫자 확인 (계산 결과 ${calc.length}개), 수정 줄 ${lines.length}개 검수 통과 → data/.preview/cards.json (커밋되지 않음)`)
for (const c of cards) {
  console.log(`  ${c.chart.kind.padEnd(12)} ${c.title}`)
  for (const w of words[c.id]!) console.log(`      ${w.id.endsWith('/A') ? 'A' : 'B'} ${w.label}`)
  for (const o of options[c.id] ?? []) console.log(`      └ ${o.label}`)
}
