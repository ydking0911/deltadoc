// 실제 공시 수치(data/, 커밋 안 함)로 패턴 카드와 해석 후보를 만들어 data/.preview/cards.json 에 쓴다.
// 실행: npm run preview:data -- [kakao|kia|hanbit] [지난 보고서.md]   (기본 kakao, hanbit은 저장소의 합성 수치와 합성 3분기 보고서)
// 지난 보고서가 있으면 보고서 단위로 바꾸고, 표·문단 수정 줄도 만들어 가운데 보고서 미리보기에 쓴다.
// 쓰기 전에 모든 원본 위치가 실제 셀을 가리키고 글자가 같은지 확인한다. 어긋나면 멈춘다.
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { calculate } from '../src/core/calculate.ts'
import { missingBasis, unmatchedNumbers } from '../src/core/check-numbers.ts'
import { findPatterns, numberNames } from '../src/core/find-patterns.ts'
import { interpret } from '../src/core/interpret.ts'
import { matchItems, reportItemsFromMarkdown } from '../src/core/match-items.ts'
import { figureLines, mentionedItems, paragraphLine, tableLines } from '../src/core/report-lines.ts'
import { reportUnit, scaleInput } from '../src/core/units.ts'
import { reviewNumbers } from '../src/core/review.ts'
import { wordings } from '../src/core/wordings.ts'
import type { SourceRef } from '../src/shared/sources.ts'
import { hanbit, kakao, kia, thresholds } from './real-data.ts'

const which = process.argv[2] ?? 'kakao'
const loaded = which === 'kia' ? await kia() : which === 'hanbit' ? await hanbit() : await kakao()
const { file, sheet } = loaded
const root = path.resolve(import.meta.dirname, '..')
const reportPath = process.argv[3] ?? (which === 'hanbit' ? path.join(root, 'fixtures/hwpx/q3-report.source.md') : undefined)
const markdown = reportPath ? await readFile(reportPath, 'utf8') : undefined
const unit = markdown && reportUnit(markdown)
const input = unit ? scaleInput(loaded.input, unit) : loaded.input
const aliases = JSON.parse(await readFile(path.join(root, 'config/item-aliases.json'), 'utf8')).groups as string[][]
const pairs = markdown ? matchItems(numberNames(input), reportItemsFromMarkdown(markdown), aliases).pairs : []
const cards = findPatterns({ ...input, mentioned: markdown ? mentionedItems(markdown, pairs) : [] }, thresholds)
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
const nameOf = (cardId: string) => pairs.find((p) => p.numbers === cardId.slice(cardId.indexOf(':') + 1))?.report
const words = Object.fromEntries(cards.map((c) => [c.id, wordings(c, calc, input.period, nameOf(c.id))]))
const noWords = cards.filter((c) => words[c.id]!.length !== 2)
if (noWords.length) throw new Error(`표현 A·B가 없는 카드: ${noWords.map((c) => c.id).join(', ')}`)
const lines = [...Object.values(words).flat(), ...Object.values(options).flat()].map((o) => ({
  location: o.id, before: '', after: o.label, basis: o.basis ?? [], choiceIds: [o.id],
}))
const problems = reviewNumbers(lines, calc)
if (problems.length) throw new Error(`검수 실패 ${problems.length}개:\n${problems.join('\n')}`)

// 지난 보고서: 표 숫자 갱신 줄과, 표현 선택지마다 문단 줄. 화면이 고른 것만 합쳐 반영한다
const periods = input.items[0]?.periods.map((p) => p.label) ?? []
const report = markdown && {
  name: path.basename(reportPath!),
  markdown,
  table: [...tableLines(markdown, calc, pairs, periods), ...figureLines(markdown, calc, pairs, periods)],
  paragraphs: Object.fromEntries(cards.flatMap((card) => words[card.id]!.map((w) => [w.id, paragraphLine(markdown, { card, wording: { option: w }, interpretation: null, cause: null, outlook: null }, [w.id], pairs)]))),
  calc,
  last: periods.at(-2),
  periods,
}

const dir = path.join(root, 'data/.preview')
await mkdir(dir, { recursive: true })
await writeFile(path.join(dir, 'cards.json'), JSON.stringify({ file, sheet, cards, options, words, report }))
if (report) console.log(`지난 보고서 ${report.name}: 단위 ${unit ?? '그대로'}, 항목 짝 ${pairs.map((p) => `${p.report}↔${p.numbers}`).join(', ')}, 표 수정 줄 ${report.table.length}개`)
console.log(`${file}: 카드 ${cards.length}개, 해석 ${Object.values(options).flat().length}개, 원본 위치 ${refs.length}개, 문장 ${texts.length}개의 숫자 확인 (계산 결과 ${calc.length}개), 수정 줄 ${lines.length}개 검수 통과 → data/.preview/cards.json (커밋되지 않음)`)
for (const c of cards) {
  console.log(`  ${c.chart.kind.padEnd(12)} ${c.title}`)
  for (const w of words[c.id]!) console.log(`      ${w.id.endsWith('/A') ? 'A' : 'B'} ${w.label}`)
  for (const o of options[c.id] ?? []) console.log(`      └ ${o.label}`)
}
