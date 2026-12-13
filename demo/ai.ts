// 웹 데모의 LLM 네 곳. 키와 지시문은 데모 서버(server/app.ts)에만 있고, 브라우저는 자료만 보낸다.
// 실행 하나에 표 하나를 받는다. 첫 호출 때 받고, 서버가 없거나 키가 없거나 한도를 넘었으면 AI 없이(null) 코드 후보만으로 돈다.
// 호출이 실패하면 빈 답으로 이어 간다 (places.ts 와 같다). 받은 답은 core 코드 검사가 다시 거른다.
import type { CalcResult } from '../src/core/calculate'
import type { Card } from '../src/shared/choices'
import type { SourceRef } from '../src/shared/sources'
import { AI_API, AI_RUN_HEADER, aiResults, type AiPlace, type AiRequest, type AiResult, type AiStatus } from '../src/shared/ai-api'

const json = { 'content-type': 'application/json' }

export async function aiStatus(): Promise<AiStatus | null> {
  try {
    const r = await fetch(AI_API)
    return r.ok ? ((await r.json()) as AiStatus) : null
  } catch {
    return null
  }
}

const clock = (ms: number) => new Date(ms).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const usd = (n: number) => `$${n.toFixed(2)}`
const providerName = { openai: 'OpenAI', claude: 'Claude' }

/** 넣기 화면의 안내. 서버가 없으면(정적 파일만) null */
export async function aiNote(): Promise<string | null> {
  const s = await aiStatus()
  if (!s) return null
  if (!s.enabled) return 'AI 후보는 꺼져 있습니다. 코드 후보만 나옵니다.'
  const where = `넣은 자료 중 항목 이름, 계산 결과, 보고서·메모 문장이 데모 서버를 거쳐 ${providerName[s.provider ?? 'openai']}로 갑니다.`
  if (s.remainingUsd <= 0) return `오늘 AI 예산(${usd(s.budgetUsd)}, 모든 방문자 합산)을 다 써서 ${s.resetsAt ? `${clock(s.resetsAt)}까지` : '내일까지'} 코드 후보만 나옵니다.`
  return `AI 후보: 오늘 남은 예산 ${usd(s.remainingUsd)} / ${usd(s.budgetUsd)} (모든 방문자 합산, 한국 시간 자정에 다시 채움, 실행 한 번에 약 $0.4). ${where}`
}

export function remoteLlm() {
  let ticket: Promise<string | null> | undefined
  const run = () =>
    (ticket ??= fetch(`${AI_API}/runs`, { method: 'POST' })
      .then(async (r) => (r.ok ? ((await r.json()) as { ticket: string }).ticket : null))
      .catch(() => null))

  /** AI를 못 쓰면 null, 부르다 실패하면 empty */
  async function call<P extends AiPlace>(place: P, body: AiRequest<P>, empty: AiResult<P>): Promise<AiResult<P> | null> {
    const t = await run()
    if (!t) return null
    try {
      const r = await fetch(`${AI_API}/${place}`, {
        method: 'POST',
        headers: { ...json, [AI_RUN_HEADER]: t },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(120_000),
      })
      if (!r.ok) return empty
      const parsed = aiResults[place].safeParse(((await r.json()) as { result?: unknown }).result)
      return parsed.success ? (parsed.data as AiResult<P>) : empty
    } catch {
      return empty
    }
  }

  const cardItems = (cards: Card[]) => cards.map(({ id, title }) => ({ id, title }))
  return {
    proposePairs: (numberItems: string[], reportItems: string[]) => call('pairs', { numberItems, reportItems }, []),
    proposeInterpretations: (cards: Card[], calc: CalcResult[]) =>
      call('interpretations', { cards: cardItems(cards), calc: calc.map(({ id, value, unit }) => ({ id, value, unit })) }, {}),
    proposeSources: (cards: Card[], paragraphs: SourceRef[]) =>
      call('sources', { cards: cardItems(cards), paragraphs: paragraphs.map(({ file, at, text }) => ({ file, at, text })) }, {}),
    polish: (chosen: string[], lastParagraph: string) => call('polish', { chosen, lastParagraph }, ''),
  }
}
