// 실행 하나를 시작한다. 웹 데모(브라우저)와 앱(메인 프로세스)이 같이 쓴다.
// 다른 것은 io뿐이다: 파일 읽기, 사본에 쓰기, 다시 읽기, LLM 네 곳과 편집장(없으면 코드만으로 돈다).
import type { CalcResult } from '../core/calculate.ts'
import type { Thresholds } from '../core/find-patterns.ts'
import type { ChangeLine } from '../shared/changes'
import type { RunCallbacks, RunHandle } from '../shared/run'
import { createChoiceBroker } from './choice-broker.ts'
import { codeDeps, type CodeDepsInput } from './code-deps.ts'
import { runReport } from './run-report.ts'

export interface RunIo {
  read: CodeDepsInput['read']
  /** 고친 마크다운을 사본에 쓰고 결과 파일 경로(또는 이름)를 돌려준다. DOCX는 수정 줄(lines)을 원본 자리에 쓴다 */
  patch(markdown: string, lines: ChangeLine[]): Promise<string>
  reread: CodeDepsInput['reread']
  /** 저장한 파일을 ②의 양식과 대조한다 (쪽·칸·크기·머리글). 내용은 달라도 된다 */
  checkForm?(output: string): Promise<string[]>
  views?: CodeDepsInput['views']
  proposePairs?: CodeDepsInput['proposePairs']
  proposeInterpretations?: CodeDepsInput['proposeInterpretations']
  proposeSources?: CodeDepsInput['proposeSources']
  polish?: CodeDepsInput['polish']
  proposePlan?: CodeDepsInput['proposePlan']
  aliases: string[][]
  thresholds: Thresholds
}

export function startRun(io: RunIo, on: RunCallbacks): RunHandle {
  const broker = createChoiceBroker()
  const abort = new AbortController()
  let calc: CalcResult[] = []
  let markdown = ''
  const deps = codeDeps({
    read: io.read,
    aliases: io.aliases,
    thresholds: io.thresholds,
    ask: (r) => broker.ask(r),
    patch: (md, lines) => ((markdown = md), io.patch(md, lines)),
    reread: io.reread,
    views: io.views,
    proposePairs: io.proposePairs,
    proposeInterpretations: io.proposeInterpretations,
    proposeSources: io.proposeSources,
    polish: io.polish,
    proposePlan: io.proposePlan,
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
      on.saved({ markdown, lines, calc, form: await io.checkForm?.(out) })
      return out
    },
  }
  void runReport(run, on.event, abort.signal)
  return { answer: (a) => broker.answer(a), stop: () => abort.abort() }
}
