// 데모의 실행기 연결. 앱(Electron)에서는 메인 프로세스가 할 일을 브라우저에서 한다.
// 실행기(run-report)와 deps(core 규칙)는 앱과 같은 코드다. 다른 것은 파일 읽기(브라우저 파일)와 저장(마크다운 내려받기)뿐이다.
import { codeDeps } from '../src/agent/code-deps'
import { createChoiceBroker } from '../src/agent/choice-broker'
import { runReport } from '../src/agent/run-report'
import type { CalcResult } from '../src/core/calculate'
import type { SourceCandidate } from '../src/core/find-sources'
import type { InterpretInput } from '../src/core/interpret'
import type { AgentEvent } from '../src/shared/agent-events'
import type { ChangeLine } from '../src/shared/changes'
import type { ChoiceAnswer } from '../src/shared/choices'
import aliasesJson from '../config/item-aliases.json'
import thresholds from '../config/pattern-thresholds.json'
import savedSources from '../fixtures/llm/sources-hanbit.json'

export interface Loaded {
  numbersName: string
  input: InterpretInput
  notes: string[]
  reportName: string
  report: string
  memo: string
}

export interface RunHandle {
  answer(a: ChoiceAnswer): boolean
  stop(): void
}

export interface RunOutput {
  markdown: string
  lines: ChangeLine[]
  calc: CalcResult[]
}

/** 메모가 저장해 둔 예시와 같을 때만 원인·전망 후보 응답을 재생한다. LLM 어댑터가 붙으면 이 자리에 들어간다 */
export const exampleMemo = savedSources.memo
const replay = (memo: string) =>
  memo.trim() === savedSources.memo ? async () => savedSources.candidates as Record<string, SourceCandidate[]> : undefined

export function startRun(
  loaded: Loaded,
  on: {
    event(e: AgentEvent): void
    calc(calc: CalcResult[], table: ChangeLine[]): void
    saved(out: RunOutput): void
    dropped(cardId: string, d: { label: string; reason: string }[]): void
  },
): RunHandle {
  const broker = createChoiceBroker()
  const abort = new AbortController()
  let calc: CalcResult[] = []
  let markdown = ''
  const deps = codeDeps({
    read: async () => ({ numbers: loaded.input, report: loaded.report, memo: loaded.memo }),
    aliases: aliasesJson.groups,
    thresholds,
    ask: (r) => broker.ask(r),
    patch: async (md) => ((markdown = md), `${loaded.reportName.replace(/\.\w+$/, '')}.이번분기.md`),
    reread: async () => markdown,
    proposeSources: replay(loaded.memo),
    onDropped: on.dropped,
  })
  const run = {
    ...deps,
    calculate: (m: Parameters<typeof deps.calculate>[0]) => {
      const c = deps.calculate(m)
      calc = c.calc
      on.calc(c.calc, deps.tableLines(c))
      return c
    },
    patch: async (lines: ChangeLine[]) => {
      const out = await deps.patch(lines)
      on.saved({ markdown, lines, calc })
      return out
    },
  }
  void runReport(run, on.event, abort.signal)
  return { answer: (a) => broker.answer(a), stop: () => abort.abort() }
}
