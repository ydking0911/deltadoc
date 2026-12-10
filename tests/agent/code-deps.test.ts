// LLM 없이 core 규칙만으로 실행기를 끝까지 돌린다. 합성 수치 파일 + 합성 3분기 보고서 → 합성 4분기 보고서.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { hanbit } from '../../preview/real-data'
import { codeDeps } from '../../src/agent/code-deps'
import { runReport } from '../../src/agent/run-report'
import { blocks } from '../../src/core/report-lines'
import type { AgentEvent } from '../../src/shared/agent-events'
import type { ChoiceAnswer, ChoiceRequest } from '../../src/shared/choices'
import { aliases, thresholds } from '../config'

const fixture = (name: string) => readFileSync(path.resolve(import.meta.dirname, '../../fixtures/hwpx', name), 'utf8')
const q3 = `${fixture('q3-report.source.md').replace(/^\|(---\|)+$/m, (s) => s.replaceAll('---', ' --- '))}\n끝.\n`
const { input } = await hanbit()

/** include할 카드 ID와 표현(A/B). 나머지는 빼고, 해석·원인·전망은 비운다 */
const answers = (pick: Record<string, 'A' | 'B'>) => (r: ChoiceRequest): ChoiceAnswer => {
  if (r.kind === 'include') return { requestId: r.id, pick: r.card.id in pick ? 'yes' : 'no' }
  if (r.kind === 'apply') return { requestId: r.id, pick: 'yes' }
  if (r.kind === 'wording') return { requestId: r.id, pick: `${r.cardId}/${pick[r.cardId]}` }
  return { requestId: r.id, skip: true }
}

const sources = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '../../fixtures/llm/sources-hanbit.json'), 'utf8'))

async function run(pick: Record<string, 'A' | 'B'>, report = q3, extra: Partial<Parameters<typeof codeDeps>[0]> = {}, answer = answers(pick)) {
  let saved = ''
  const events: AgentEvent[] = []
  const deps = codeDeps({
    read: async () => ({ numbers: input, report, memo: sources.memo }),
    aliases,
    thresholds,
    ask: async (r) => answer(r),
    patch: async (md) => ((saved = md), 'out.hwpx'),
    reread: async () => saved,
    ...extra,
  })
  const output = await runReport(deps, (e) => events.push(e))
  return { output, saved, events }
}

describe('codeDeps (LLM 없이)', () => {
  it('합성 수치 + 합성 3분기 보고서 → 고르고 저장하면 합성 4분기 보고서와 같다', async () => {
    const { output, saved, events } = await run({ 'qoq:영업수익': 'A', 'qoq:영업이익': 'A' })
    expect(output).toBe('out.hwpx')
    expect(blocks(saved)).toEqual(blocks(fixture('q4-report.edited.md')))
    expect(events.filter((e) => e.type === 'card')).toHaveLength(20) // 정답 19개 + 지난 보고서에 문장이 있는 영업수익
  })

  it('이익률 카드도 고르면 영업이익 문단에 이어 쓴다', async () => {
    const { saved } = await run({ 'qoq:영업수익': 'B', 'qoq:영업이익': 'A', 'margin:영업이익': 'A' })
    expect(blocks(saved)).toContain('영업이익은 전분기 대비 38.2% 감소한 23,300백만원입니다. 영업이익률은 7.2%에서 4.4%로 2.8%p 하락했습니다.')
    expect(blocks(saved)).toContain('영업수익은 전분기 대비 증가했습니다.')
  })

  it('지난 값이 남는 문단이 있으면 검수에서 멈추고 이유를 알린다', async () => {
    const { output, events } = await run({ 'qoq:영업이익': 'A' })
    expect(output).toBeNull()
    const failed = events.find((e) => e.type === 'review-failed')
    expect(failed).toMatchObject({ problems: ['b5: 지난 값 "4.1%"가 남아 있다 (rate:영업수익:2Q→3Q)', 'b5: 지난 값 "520,100"가 남아 있다 (value:영업수익:3Q)'] })
    expect(events.at(-1)).toMatchObject({ type: 'error', error: { code: 'REVIEW_FAILED' } })
  })

  it('직접 쓴 원인의 틀린 숫자는 반영 전에 잡히고, 다시 고르면 저장된다 (12-11 기준)', async () => {
    const problems: string[][] = []
    let causes = 0
    const { output, saved } = await run({}, q3, {}, (r) => {
      if (r.kind === 'apply') return (problems.push(r.problems), { requestId: r.id, pick: r.problems.length ? 'no' : 'yes' })
      if (r.kind === 'cause' && r.cardId === 'qoq:영업이익') return { requestId: r.id, write: causes++ === 0 ? '외주 개발비가 2,400백만원 늘었습니다.' : '외주 개발비가 늘었습니다.' }
      return answers({ 'qoq:영업수익': 'A', 'qoq:영업이익': 'A' })(r)
    })
    expect(problems[0]).toEqual(['b6: 근거에 없는 숫자 "2,400"'])
    expect(output).toBe('out.hwpx')
    expect(blocks(saved)).toContain('영업이익은 전분기 대비 38.2% 감소한 23,300백만원입니다. 외주 개발비가 늘었습니다.')
  })

  it('저장한 파일에서 고르지 않은 곳이 바뀌었으면 결과 확인에서 멈춘다', async () => {
    // 문서 고치기가 잘못돼 제목을 건드린 경우. 고친 글은 모두 들어 있어도 잡아야 한다
    let written = ''
    const { output, events } = await run({ 'qoq:영업수익': 'A', 'qoq:영업이익': 'A' }, q3, {
      patch: async (md) => ((written = md), 'out.hwpx'),
      reread: async () => written.replace('2. 주요 내용', '2. 요약'),
    })
    expect(output).toBeNull()
    expect(events.at(-1)).toMatchObject({ type: 'error', error: { code: 'VERIFY_FAILED', detail: '5번째 블록: 기대 "## 2. 주요 내용" / 결과 "## 2. 요약"' } })
  })

  it('억원 보고서면 억원으로 쓴다', async () => {
    const eok = q3
      .replace('(단위: 백만원, 합성 데이터)', '(단위: 억원, 합성 데이터)')
      .replace(/542,300 \| 520,100/, '5,423 | 5,201')
      .replace(/503,900 \| 482,400/, '5,039 | 4,824')
      .replace(/38,400 \| 37,700/, '384 | 377')
      .replace('520,100백만원', '5,201억원')
      .replace('37,700백만원', '377억원')
    const { output, saved } = await run({ 'qoq:영업수익': 'A', 'qoq:영업이익': 'A' }, eok)
    expect(output).toBe('out.hwpx')
    expect(blocks(saved)).toContain('영업이익은 전분기 대비 38.2% 감소한 233억원입니다.')
    expect(saved).toContain('| 영업비용 | 4,824 | 5,062 | +4.9% |')
  })

  it('원인·전망 후보(저장해 둔 응답)는 출처 검사를 거쳐 나오고, 고르면 출처 문장과 함께 들어간다', async () => {
    const dropped: string[] = []
    const asked: string[] = []
    const pickCause = (r: ChoiceRequest): ChoiceAnswer => {
      if ((r.kind === 'cause' || r.kind === 'outlook') && r.options.length) {
        asked.push(...r.options.map((o) => `${r.kind} ${o.label} ← ${o.sources!.map((s) => `${s.file}:${s.at} ${s.text}`).join()}`))
        return { requestId: r.id, pick: r.options[0]!.id }
      }
      return answers({ 'qoq:영업수익': 'A', 'qoq:영업이익': 'A' })(r)
    }
    const { output, saved } = await run({}, q3, {
      proposeSources: async () => sources.candidates,
      onDropped: (id, d) => dropped.push(...d.map((x) => `${id} ${x.reason}`)),
    }, pickCause)
    expect(output).toBe('out.hwpx')
    expect(asked).toEqual([
      'cause 신규 사업 준비로 외주 개발비가 늘었습니다. ← memo:p1 외주 개발비가 신규 사업 준비로 늘었다',
      'outlook 신작 출시는 내년 상반기로 미뤄졌습니다. ← memo:p2 신작 출시가 내년 상반기로 밀렸다',
    ])
    expect(dropped).toEqual(['qoq:영업이익 없는 문단 번호 (memo:p9)'])
    expect(blocks(saved)).toContain('영업이익은 전분기 대비 38.2% 감소한 23,300백만원입니다. 신규 사업 준비로 외주 개발비가 늘었습니다. 신작 출시는 내년 상반기로 미뤄졌습니다.')
  })
})
