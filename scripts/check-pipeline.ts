// 파이프라인 확인: testdata/ 의 사례마다 (지난 보고서 + 이번 수치) → 이번 보고서를 키 없이 돌려 결과를 요약한다.
// 실행: npm run check:pipeline -- [사례 이름 일부]
// 사례 폴더: numbers.csv|xlsx(이번 분기까지 수치), report.docx|hwpx|md(지난 분기 보고서), memo.md(선택), expected.md(선택, 정답 이번 보고서)
// 결과: 사례/out/ 에 이번 보고서(md)와 요약을 쓰고, 지난 실행 요약과 견줘 늘고 준 것을 보여준다.
// 두 방식으로 돈다. auto: 이야기를 모두 빼고 코드가 자동으로 고치는 것만. pick: 이야기마다 첫 데이터·첫 그래프·첫 문장을 고른다.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { patchDocxBytes, readDocx, readDocxForm } from '../src/adapters/docx/docx.ts'
import { checkForm, formFromMarkdown, formStale, formSummary } from '../src/core/check-form.ts'
import { csvCells } from '../src/adapters/csv/parse-csv.ts'
import { readHwpx } from '../src/adapters/kordoc/hwpx.ts'
import { loadCells } from '../src/adapters/xlsx/read-cells.ts'
import { codeDeps } from '../src/agent/code-deps.ts'
import { runReport } from '../src/agent/run-report.ts'
import { numberNames } from '../src/core/find-patterns.ts'
import { matchItems, reportItemsFromMarkdown } from '../src/core/match-items.ts'
import { readNumbers, type BreakdownRule } from '../src/core/read-numbers.ts'
import { applyLines, blocks, compareReports, periodsOf, renamePeriod } from '../src/core/report-lines.ts'
import { reportUnit, scaleInput } from '../src/core/units.ts'
import { VIEW_TAG } from '../src/core/view-options.ts'
import type { ChangeLine } from '../src/shared/changes'
import type { ChoiceAnswer, ChoiceRequest } from '../src/shared/choices'

const root = path.resolve(import.meta.dirname, '..')
const json = async (p: string) => JSON.parse(await readFile(path.join(root, p), 'utf8'))
const rules = (await json('config/breakdowns.json')).rules as BreakdownRule[]
const aliases = (await json('config/item-aliases.json')).groups as string[][]
const thresholds = await json('config/pattern-thresholds.json')
const lf = (t: string) => t.replace(/\r\n?/g, '\n')

async function readCase(dir: string) {
  const files = await readdir(dir)
  const find = (re: RegExp) => files.find((f) => re.test(f))
  const nf = find(/^numbers\.(csv|xlsx)$/)
  const rf = find(/^report\.(docx|hwpx|md)$/)
  if (!nf || !rf) return null
  const nb = await readFile(path.join(dir, nf))
  const sheet = nf.endsWith('.csv') ? csvCells(nb.toString('utf8'), nf) : (await loadCells(nb.buffer.slice(nb.byteOffset, nb.byteOffset + nb.byteLength) as ArrayBuffer))[0]!
  const rb = await readFile(path.join(dir, rf))
  let report: string
  if (rf.endsWith('.md')) report = lf(rb.toString('utf8'))
  else if (rf.endsWith('.hwpx')) report = await readHwpx(rb)
  else report = await readDocx(rb)
  const opt = async (f: string) => (files.includes(f) ? lf(await readFile(path.join(dir, f), 'utf8')) : undefined)
  return { nf, rf, sheet, report, bytes: rb, memo: (await opt('memo.md')) ?? '', expected: await opt('expected.md') }
}

/** 정답 블록 중 결과에 같은 블록이 없는 것. 자리로 견주면 한 블록이 빠질 때 뒤가 모두 달라 보여서 블록 단위로 찾는다 */
const squash = (b: string) => b.split('\n').filter((r) => !/^\|[\s:|-]+\|$/.test(r.trim())).join('').replace(/\s+/g, '')
function missing(expected: string, got: string): string[] {
  const have = new Set(blocks(got).map(squash))
  return blocks(expected).filter((b) => !have.has(squash(b)))
}

type Mode = 'auto' | 'pick'
/** 이번 실행에서 사람에게 물은 빈 칸 */
let fills: string[] = []
const answer = (mode: Mode) => (r: ChoiceRequest): ChoiceAnswer => {
  // 이야기마다 첫 카드를 그 항목 이름이 든 절의 자리(없으면 첫 자리)에 놓는다
  if (r.kind === 'place') {
    const firsts = [...new Map(r.cards.map((c) => [c.id.slice(c.id.indexOf(':') + 1), c])).values()]
    return { requestId: r.id, place: mode === 'pick' && r.slots.length ? firsts.map((c) => ({ cardId: c.id, location: (r.slots.find((x) => x.before.includes(c.id.slice(c.id.indexOf(':') + 1))) ?? r.slots.find((x) => x.label.includes(c.id.slice(c.id.indexOf(':') + 1))) ?? r.slots[0])!.location })) : [] }
  }
  if (r.kind === 'view') return { requestId: r.id, pick: r.options[0]!.id }
  if (r.kind === 'wording') return r.options[0] ? { requestId: r.id, pick: r.options[0].id } : { requestId: r.id, skip: true }
  if (r.kind === 'apply') return { requestId: r.id, pick: r.problems.length ? 'no' : 'yes' }
  // 값이 없는 칸은 비워 둔다(사람이 적을 값을 지어내지 않는다). 물은 칸은 요약에 남긴다
  if (r.kind === 'fill') fills.push(`${r.label} (지난 "${r.before}")`)
  return { requestId: r.id, skip: true }
}

async function runCase(c: NonNullable<Awaited<ReturnType<typeof readCase>>>, mode: Mode) {
  let saved = ''
  let lines: ChangeLine[] = []
  let retries = 0
  fills = []
  const deps = codeDeps({
    read: async () => ({ numbers: readNumbers(c.sheet, rules).input, report: c.report, memo: c.memo }),
    aliases,
    thresholds,
    views: true,
    // 반영을 거절하면 같은 자리를 다시 묻는다. 검수에 걸린 자리가 끝없이 돌지 않게 두 번째에는 그래프·표 없이 문장도 넣지 않는다
    ask: async (r) => (retries > 0 && r.kind === 'view' ? { requestId: r.id, pick: r.options.at(-1)!.id } : retries > 0 && r.kind === 'wording' ? ((retries = 0), { requestId: r.id, skip: true }) : (r.kind === 'apply' && r.problems.length && retries++, answer(mode)(r))),
    patch: async (md) => ((saved = md), 'out.md'),
    reread: async () => saved,
  })
  const events: { type: string; [k: string]: unknown }[] = []
  const output = await runReport({ ...deps, patch: (l) => ((lines = l), deps.patch(l)) }, (e) => events.push(e))
  const error = events.find((e) => e.type === 'error') as { error: { message: string; detail?: string } } | undefined
  const failed = events.filter((e) => e.type === 'review-failed').at(-1) as { problems: string[] } | undefined
  return { output, saved, lines, error, problems: failed?.problems ?? [] }
}

const filter = process.argv[2]
const base = path.join(root, 'testdata')
const names = (await readdir(base, { withFileTypes: true })).filter((d) => d.isDirectory() && (!filter || d.name.includes(filter))).map((d) => d.name).sort()
const table: string[][] = []
for (const name of names) {
  const dir = path.join(base, name)
  const c = await readCase(dir)
  if (!c) continue
  const out = path.join(dir, 'out')
  await mkdir(out, { recursive: true })
  const read = readNumbers(c.sheet, rules)
  const unit = reportUnit(c.report)
  const input = unit ? scaleInput(read.input, unit) : read.input
  const reportItems = reportItemsFromMarkdown(c.report)
  const { pairs } = matchItems(numberNames(input), reportItems, aliases)
  const unpaired = reportItems.filter((i) => !pairs.some((p) => p.report === i))

  const lines: string[] = [`# ${name}`, '', `수치: ${c.nf} · ${read.notes.join(' · ')}`, `보고서: ${c.rf} · 블록 ${blocks(c.report).length}개`]
  // 양식은 ②를 넣을 때 먼저 뽑는다. ④는 이 양식의 칸에 ③을 채워 만들고, 마지막에 이 양식과 대조한다
  const last = periodsOf(read.input.items).at(-2) ?? ''
  const form = c.rf.endsWith('.docx') ? await readDocxForm(c.bytes) : formFromMarkdown(c.report)
  lines.push(`양식: ${formSummary(form)}`, ...formStale(form).map((x) => `- 바꿀 곳: ${x}`))
  lines.push(`보고서 항목 ${reportItems.length}개 중 짝 ${reportItems.length - unpaired.length}개${unpaired.length ? ` · 짝 없음: ${unpaired.join(', ')}` : ''}`)
  const row = [name]
  for (const mode of ['auto', 'pick'] as const) {
    const r = await runCase(c, mode)
    const auto = r.lines.filter((l) => l.choiceIds.length === 0)
    const isCell = (l: ChangeLine) => /:r\d+:c\d+$/.test(l.location)
    const blanked = auto.filter((l) => isCell(l) && l.after === '' && l.before !== '')
    const dropped = auto.filter((l) => !isCell(l) && l.after === '' && l.before !== '')
    const views = r.lines.filter((l) => l.location.endsWith(VIEW_TAG))
    lines.push('', `## ${mode === 'auto' ? '자동 수정만' : '이야기마다 첫 선택'}`)
    if (r.error) lines.push(`멈춤: ${r.error.error.message}`, ...r.problems.map((p) => `- ${p}`), ...(r.problems.length ? [] : [r.error.error.detail ?? '']))
    else {
      lines.push(`저장함 · 자동 줄 ${auto.length}개 (물은 빈 칸 ${fills.length}·비워 둠 ${blanked.length}, 지운 지난 설명 ${dropped.length}) · 고른 줄 ${r.lines.length - auto.length}개 (그래프·표 ${views.length})`)
      for (const f of fills) lines.push(`- 물은 빈 칸: ${f}`)
      const result = applyLines(c.report, r.lines)
      await writeFile(path.join(out, `${mode}.md`), result)
      // DOCX: 원본에 반영하고 다시 읽어, 마크다운으로 기대한 결과와 블록마다 견준다
      if (c.rf.endsWith('.docx')) {
        const patched = await patchDocxBytes(c.bytes, r.lines, (t) => renamePeriod(t, last, periodsOf(read.input.items).at(-1)!))
        await writeFile(path.join(out, `${mode}.docx`), patched.data)
        // 앱의 결과 확인(compareReports)과 같은 비교: md의 그래프 블록은 DOCX의 차트 머리 + 표와 같게 본다
        const diff = compareReports(result, await readDocx(patched.data))
        lines.push(`DOCX 반영: 건너뜀 ${patched.skipped.length}개, 다시 읽은 결과와 다른 곳 ${diff.length}개`, ...patched.skipped.slice(0, 10).map((x) => `- 건너뜀 ${x}`), ...diff.slice(0, 10).map((x) => `- ${x}`))

      }
      // 앱과 같은 양식 검사: 저장한 결과를 ②의 양식과 대조한다
      const after = c.rf.endsWith('.docx') ? await readDocxForm((await patchDocxBytes(c.bytes, r.lines, (t) => renamePeriod(t, last, periodsOf(read.input.items).at(-1)!))).data) : formFromMarkdown(result)
      const formProblems = checkForm(form, after, last)
      lines.push(`양식 검사: 문제 ${formProblems.length}개`, ...formProblems.map((x) => `- ${x}`))
      if (c.expected) {
        const diff = missing(c.expected, result)
        lines.push(`정답 블록 ${blocks(c.expected).length}개 중 결과에 없는 것 ${diff.length}개`, ...diff.map((d) => `- ${d.replace(/\n/g, ' ⏎ ').slice(0, 160)}`))
      }
    }
    row.push(r.error ? `멈춤 (검수 ${r.problems.length})` : `${r.lines.length}줄`)
    row.push(c.expected && !r.error ? String(missing(c.expected, applyLines(c.report, r.lines)).length) : '-')
  }
  const summary = lines.join('\n')
  // 지난 요약은 summary.prev.md 로 남겨 diff 로 견준다
  const prev = await readFile(path.join(out, 'summary.md'), 'utf8').catch(() => '')
  if (prev) await writeFile(path.join(out, 'summary.prev.md'), prev)
  await writeFile(path.join(out, 'summary.md'), `${summary}\n`)
  console.log(`${summary}\n\n${!prev ? '(첫 실행)' : prev.trim() === summary.trim() ? '(지난 실행과 같음)' : '(지난 실행과 달라짐: diff out/summary.prev.md out/summary.md)'}\n`)
  table.push(row)
}
console.log('사례 | 자동 수정만 | 정답에서 빠진 블록 | 이야기마다 첫 선택 | 정답에서 빠진 블록')
for (const r of table) console.log(r.join(' | '))
