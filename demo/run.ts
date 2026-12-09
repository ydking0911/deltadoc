// 데모의 실행기 연결. 앱(Electron)에서는 메인 프로세스가 할 일을 브라우저에서 한다.
// 실행기(start-run)와 규칙(core)은 앱과 같은 코드다. 다른 것은 파일 읽기(브라우저 파일)와 저장(마크다운 내려받기)뿐이다.
import { replaySources } from '../src/adapters/llm/replay-sources'
import { startRun as start } from '../src/agent/start-run'
import type { Loaded, RunCallbacks, RunHandle } from '../src/shared/run'
import aliasesJson from '../config/item-aliases.json'
import thresholds from '../config/pattern-thresholds.json'

export { exampleMemo } from '../src/adapters/llm/replay-sources'

export function startRun(loaded: Loaded, on: RunCallbacks): RunHandle {
  let markdown = ''
  return start(
    {
      read: async () => ({ numbers: loaded.input, report: loaded.report, memo: loaded.memo }),
      patch: async (md) => ((markdown = md), `${loaded.reportName.replace(/\.\w+$/, '')}.이번분기.md`),
      reread: async () => markdown,
      proposeSources: replaySources(loaded.memo),
      aliases: aliasesJson.groups,
      thresholds,
    },
    on,
  )
}
