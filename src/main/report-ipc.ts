// 화면의 요청을 받아 파일을 읽고, 실행기를 돌리고, 결과를 저장한다 (계약: src/shared/ipc.ts).
// 실행기(start-run)와 규칙(core)은 웹 데모와 같은 코드다. 여기서 다른 것은 파일과 HWPX(kordoc)·DOCX뿐이다.
import { app, dialog, ipcMain, shell } from 'electron'
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import aliasesJson from '../../config/item-aliases.json'
import breakdowns from '../../config/breakdowns.json'
import thresholds from '../../config/pattern-thresholds.json'
import { csvCells } from '../adapters/csv/parse-csv'
import { patchDocxBytes, readDocx, readDocxForm } from '../adapters/docx/docx'
import { patchHwpxBytes, readHwpx } from '../adapters/kordoc/hwpx'
import { claudeLlm } from '../adapters/llm/claude'
import { openaiLlm } from '../adapters/llm/openai'
import { exampleMemo, replaySources } from '../adapters/llm/replay-sources'
import { loadCells } from '../adapters/xlsx/read-cells'
import { startRun } from '../agent/start-run'
import { checkForm, formFromMarkdown, formStale, formSummary } from '../core/check-form'
import { readNumbers, type BreakdownRule } from '../core/read-numbers'
import { periodsOf, renamePeriod } from '../core/report-lines'
import type { ReportForm } from '../shared/form'
import type { ChangeLine } from '../shared/changes'
import type { ChoiceAnswer } from '../shared/choices'
import { CH, type SampleFiles } from '../shared/ipc'
import type { NumbersFile, ReportFile, RunHandle, RunMessage } from '../shared/run'
import { nuriMemo, type SampleId } from '../shared/samples'

const rules = breakdowns.rules as BreakdownRule[]
const lf = (text: string) => text.replace(/\r\n?/g, '\n')

interface Report {
  name: string
  markdown: string
  /** HWPX 원본. 없으면 마크다운 보고서다 */
  hwpx?: Uint8Array
  /** DOCX 원본 */
  docx?: Uint8Array
  /** 양식. ④는 이 양식의 칸에 채우고, 저장한 뒤 이 양식과 대조한다 */
  form: ReportForm
}

// 창 하나, 작업 하나. 마지막으로 읽은 두 파일과 지금 도는 실행을 기억한다
const session: { numbers?: NumbersFile; report?: Report; output?: string; run?: { id: string; handle: RunHandle } } = {}

/** 시트가 여럿이면 기간 머리를 찾은 첫 시트를 쓴다 */
async function loadNumbers(file: string): Promise<NumbersFile> {
  const name = path.basename(file)
  const data = await readFile(file)
  const sheets = /\.csv$/i.test(name)
    ? [csvCells(data.toString('utf8'), name)]
    : await loadCells(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer)
  const errors: string[] = []
  for (const sheet of sheets) {
    try {
      return { name, sheet, read: readNumbers(sheet, rules) }
    } catch (e) {
      errors.push(`${sheet.name}: ${(e as Error).message}`)
    }
  }
  throw new Error(errors.join(' / ') || '시트가 없습니다')
}

async function loadReport(file: string): Promise<Report> {
  const name = path.basename(file)
  const data = await readFile(file)
  if (/\.docx$/i.test(name)) return { name, markdown: await readDocx(data), docx: data, form: await readDocxForm(data) }
  const markdown = /\.hwpx$/i.test(name) ? await readHwpx(data) : lf(data.toString('utf8'))
  return { name, markdown, ...(/\.hwpx$/i.test(name) ? { hwpx: data } : {}), form: formFromMarkdown(markdown) }
}

/** 원본은 두고, 임시 폴더의 사본에 쓴다. 저장할 곳은 저장 화면에서 고른다 */
async function writeCopy(report: Report, markdown: string, lines: ChangeLine[], periods: string[]): Promise<string> {
  const dir = path.join(app.getPath('temp'), 'deltadoc')
  await mkdir(dir, { recursive: true })
  const out = path.join(dir, report.name.replace(/(\.\w+)$/, '.이번분기$1'))
  if (report.hwpx) {
    const patched = await patchHwpxBytes(report.hwpx, markdown)
    if (patched.skipped.length) console.warn('[deltadoc] 반영하지 못한 곳:', patched.skipped)
    await writeFile(out, patched.data)
  } else if (report.docx) {
    const [from, to] = periods.slice(-2)
    const patched = await patchDocxBytes(report.docx, lines, from && to ? (t) => renamePeriod(t, from, to) : undefined)
    if (patched.skipped.length) console.warn('[deltadoc] 반영하지 못한 곳:', patched.skipped)
    await writeFile(out, patched.data)
  } else {
    await writeFile(out, markdown, 'utf8')
  }
  return out
}

const samples: Record<SampleId, { numbers: string; report: string; memo: string }> = {
  hanbit: { numbers: 'fixtures/numbers/hanbit.xlsx', report: 'fixtures/hwpx/q3-report.hwpx', memo: exampleMemo },
  nuri: { numbers: 'fixtures/numbers/nuri.xlsx', report: 'fixtures/hwpx/nuri-q3.source.md', memo: nuriMemo },
}

const toFile = (r: Report): ReportFile => ({ name: r.name, text: r.markdown, form: { summary: formSummary(r.form), stale: formStale(r.form) } })

/** 키가 있는 쪽 LLM. 없으면 원인·전망만 저장해 둔 예시 응답을 재생한다 (한빛 예시 메모일 때) */
function llmFor(memo: string) {
  const llm = process.env.OPENAI_API_KEY ? openaiLlm() : process.env.ANTHROPIC_API_KEY ? claudeLlm() : undefined
  if (!llm) return { proposeSources: replaySources(memo) }
  const { uses, ...places } = llm
  return { ...places, uses }
}

export function registerReportIpc(): void {
  ipcMain.handle(CH.loadNumbers, async (_e, file: string) => (session.numbers = await loadNumbers(file)))

  ipcMain.handle(CH.loadReport, async (_e, file: string) => toFile((session.report = await loadReport(file))))

  ipcMain.handle(CH.loadSample, async (_e, id: SampleId): Promise<SampleFiles> => {
    const s = samples[id]
    const root = app.getAppPath()
    session.numbers = await loadNumbers(path.join(root, s.numbers))
    session.report = await loadReport(path.join(root, s.report))
    return { numbers: session.numbers, report: toFile(session.report), memo: s.memo }
  })

  ipcMain.handle(CH.run, (e, runId: string, memo: string) => {
    session.run?.handle.stop()
    const { numbers, report } = session
    if (!numbers || !report) throw new Error('수치 파일과 지난 분기 보고서를 먼저 넣어야 합니다')
    const send = (m: RunMessage) => {
      if (!e.sender.isDestroyed()) e.sender.send(CH.message, runId, m)
    }
    const llm = llmFor(memo)
    const handle = startRun(
      {
        read: async () => ({ numbers: numbers.read.input, report: report.markdown, memo }),
        patch: async (markdown, lines) => (session.output = await writeCopy(report, markdown, lines, periodsOf(numbers.read.input.items))),
        reread: async (file) => (await loadReport(file)).markdown,
        checkForm: async (file) => checkForm(report.form, (await loadReport(file)).form, periodsOf(numbers.read.input.items).at(-2) ?? ''),
        views: report.hwpx ? 'table' : true, // HWPX에는 표는 넣을 수 있지만 그래프는 못 넣는다
        ...llm,
        aliases: aliasesJson.groups,
        thresholds,
      },
      {
        event: (event) => {
          // 키 값은 남기지 않는다. 곳마다 토큰과 시간만 남긴다
          if (event.type === 'done' && 'uses' in llm) console.log('[deltadoc] LLM', llm.uses)
          send({ kind: 'event', event })
        },
        calc: (calc, table) => send({ kind: 'calc', calc, table }),
        saved: (out) => send({ kind: 'saved', out }),
        dropped: (cardId, dropped) => send({ kind: 'dropped', cardId, dropped }),
      },
    )
    session.run = { id: runId, handle }
  })

  ipcMain.handle(CH.answer, (_e, runId: string, answer: ChoiceAnswer) => (session.run?.id === runId ? session.run.handle.answer(answer) : false))

  ipcMain.handle(CH.stop, (_e, runId: string) => {
    if (session.run?.id !== runId) return
    session.run.handle.stop()
    session.run = undefined
  })

  ipcMain.handle(CH.save, async () => {
    if (!session.output) throw new Error('저장할 결과가 없습니다')
    const picked = await dialog.showSaveDialog({
      defaultPath: path.join(app.getPath('documents'), path.basename(session.output)),
    })
    if (picked.canceled || !picked.filePath) return null
    await copyFile(session.output, picked.filePath)
    shell.showItemInFolder(picked.filePath)
    return picked.filePath
  })
}
