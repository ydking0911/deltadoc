import { describe, expect, it } from 'vitest'
import { createChoiceBroker } from '../../src/agent/choice-broker'
import { MAX_REVIEW, runReport, type Deps } from '../../src/agent/run-report'
import type { AgentEvent } from '../../src/shared/agent-events'
import type { ChangeLine } from '../../src/shared/changes'
import type { ChartSpec } from '../../src/shared/charts'
import type { Card, ChoiceAnswer, ChoiceRequest } from '../../src/shared/choices'

const chart: ChartSpec = { kind: 'bar-compare', title: '', series: [] }
const cards: Card[] = [
  { id: 'op', agent: 'calc', title: '영업이익 전분기 대비 -38.2%', evidence: ['opIncome'], chart },
  { id: 'rev', agent: 'calc', title: '매출 전분기 대비 +1.8%', evidence: ['revenue'], chart },
]
const tableLine: ChangeLine = { location: 'table', before: '37,700', after: '23,300', basis: ['c1'], choiceIds: [] }

type LineRequest = Extract<ChoiceRequest, { kind: 'line' }>
type Answerer = (r: ChoiceRequest) => ChoiceAnswer | Promise<ChoiceAnswer>

/** 기본 답: op 카드만 넣고, 표현 A, 해석 첫 번째, 원인은 직접 쓰기, 전망은 비우기, 반영 */
const defaultAnswer: Answerer = (r) => {
  if (r.kind === 'include') return { requestId: r.id, pick: r.card.id === 'op' ? 'yes' : 'no' }
  if (r.kind === 'apply') return { requestId: r.id, pick: 'yes' }
  if (r.kind === 'wording' || r.kind === 'interpretation') return { requestId: r.id, pick: r.options[0]!.id }
  if (r.kind === 'cause') return { requestId: r.id, write: '신규 사업 준비로 외주비가 늘었다' }
  return { requestId: r.id, skip: true }
}

function fakeDeps(over: Partial<Deps<{ rows: string[] }, null, null>> = {}, answer: Answerer = defaultAnswer) {
  const deps: Deps<{ rows: string[] }, null, null> = {
    read: async () => ({ rows: ['revenue', 'opIncome'] }),
    match: async () => null,
    calculate: () => null,
    findPatterns: () => cards,
    interpret: async () => ({ op: [{ id: 'i1', label: '매출보다 비용이 더 늘었다' }] }),
    findSources: async () => ({ op: { cause: [], outlook: [] } }),
    wordings: () => [
      { id: 'A', label: '영업이익은 전분기 대비 38.2% 감소했다' },
      { id: 'B', label: '영업이익은 전분기 대비 감소했다' },
    ],
    tableLines: () => [tableLine],
    compose: async (s, ids) => [
      { location: `p-${s.card.id}`, before: '', after: s.card.title, basis: s.card.evidence, choiceIds: ids },
    ],
    review: () => [],
    patch: async () => 'out.hwpx',
    verify: async () => [],
    ask: async (r) => answer(r),
    ...over,
  }
  return deps
}

async function run(deps: Deps<{ rows: string[] }, null, null>, signal?: AbortSignal) {
  const events: AgentEvent[] = []
  const output = await runReport(deps, (e) => events.push(e), signal)
  return { output, events }
}

describe('runReport', () => {
  it('사용자가 고른 카드만 수정 목록에 들어가고 저장까지 끝난다', async () => {
    let patched: ChangeLine[] = []
    const { output, events } = await run(fakeDeps({ patch: async (l) => ((patched = l), 'out.hwpx') }))

    expect(output).toBe('out.hwpx')
    expect(patched.map((l) => l.location)).toEqual(['table', 'p-op'])
    expect(events.at(-1)).toMatchObject({ type: 'done', output: 'out.hwpx' })
  })

  it('모든 이벤트의 seq가 1부터 1씩 늘어난다', async () => {
    const { events } = await run(fakeDeps())
    expect(events.map((e) => e.seq)).toEqual(events.map((_, i) => i + 1))
  })

  it('사용자가 답할 때까지 다음 단계로 가지 않는다', async () => {
    const broker = createChoiceBroker()
    const events: AgentEvent[] = []
    const done = runReport(fakeDeps({ ask: broker.ask }), (e) => events.push(e))
    await tick()

    const wait = events.at(-1)
    expect(wait).toMatchObject({ type: 'wait', step: 'choose', request: { kind: 'include' } })
    expect(events.some((e) => e.type === 'step' && e.step === 'changes')).toBe(false)

    // 이후 질문은 기본 답으로 받는다
    broker.answer({ requestId: (wait as { request: ChoiceRequest }).request.id, pick: 'no' })
    for (let i = 0; i < 20 && !events.some((e) => e.type === 'done'); i++) {
      await tick()
      const last = events.at(-1)
      if (last?.type === 'wait') broker.answer(await defaultAnswer(last.request))
    }
    expect(await done).toBe('out.hwpx')
  })

  it('없는 선택지를 고르면 받지 않고 다시 묻는다', async () => {
    let tries = 0
    const answer: Answerer = (r) =>
      r.kind === 'wording' && tries++ === 0 ? { requestId: r.id, pick: 'Z' } : defaultAnswer(r)
    const { events } = await run(fakeDeps({}, answer))

    const wordingWaits = events.filter((e) => e.type === 'wait' && e.request.kind === 'wording')
    expect(wordingWaits).toHaveLength(2)
    expect(events.at(-1)?.type).toBe('done')
  })

  it('표현은 비워 둘 수 없다', async () => {
    let tries = 0
    const answer: Answerer = (r) =>
      r.kind === 'wording' && tries++ === 0 ? { requestId: r.id, skip: true } : defaultAnswer(r)
    const { events } = await run(fakeDeps({}, answer))
    expect(events.filter((e) => e.type === 'wait' && e.request.kind === 'wording')).toHaveLength(2)
  })

  it('반영을 거절하면 그 카드를 다시 묻는다', async () => {
    let applies = 0
    const answer: Answerer = (r) =>
      r.kind === 'apply' ? { requestId: r.id, pick: applies++ === 0 ? 'no' : 'yes' } : defaultAnswer(r)
    const { events, output } = await run(fakeDeps({}, answer))
    expect(events.filter((e) => e.type === 'wait' && e.request.kind === 'wording')).toHaveLength(2)
    expect(output).toBe('out.hwpx')
  })

  it('사용자 선택이 없는 문장 줄이 들어가면 검수가 막는다', async () => {
    const compose: Deps<{ rows: string[] }, null, null>['compose'] = async () => [
      { location: 'p-sneak', before: '', after: 'AI가 덧붙인 문장', basis: [], choiceIds: [] },
    ]
    const { events, output } = await run(fakeDeps({ compose }))

    expect(output).toBeNull()
    const failed = events.filter((e) => e.type === 'review-failed')
    expect(failed).toHaveLength(MAX_REVIEW)
    expect(failed[0]).toMatchObject({ problems: [expect.stringContaining('UNCHOSEN')] })
    expect(events.at(-1)).toMatchObject({ type: 'error', error: { code: 'REVIEW_FAILED' } })
  })

  it('검수가 실패하면 다시 만들고, 통과하면 저장한다', async () => {
    const attempts: number[] = []
    let reviews = 0
    const { output } = await run(
      fakeDeps({
        compose: async (s, ids, attempt) => (
          attempts.push(attempt),
          [{ location: 'p-op', before: '', after: s.card.title, basis: [], choiceIds: ids }]
        ),
        review: () => (reviews++ === 1 ? ['숫자 37,700이 남아 있다'] : []), // 0번째는 반영 전 검수(위치가 없어 이 카드 문제로 보이지 않음)
      }),
    )
    expect(attempts).toEqual([1, 2])
    expect(output).toBe('out.hwpx')
  })

  it('반영 전 검수는 이 카드 위치의 문제만 보여주고, 걸린 줄의 반영(yes)은 받지 않는다', async () => {
    const applies: { id: string; problems: string[]; pick: string }[] = []
    let causes = 0
    await run(
      fakeDeps(
        {
          compose: async (s, ids) => [{ location: 'p-op', before: '', after: s.cause && 'written' in s.cause ? s.cause.written : '', basis: [], choiceIds: ids }],
          // 직접 쓴 원인의 근거 없는 숫자는 이 카드 것, p-other 문제는 다른 곳의 것
          review: (lines) => [...lines.filter((l) => /30%/.test(l.after)).map((l) => `${l.location}: 근거에 없는 숫자 "30%"`), 'p-other: 지난 값이 남아 있다'],
        },
        (r) => {
          if (r.kind !== 'apply') return r.kind === 'cause' ? { requestId: r.id, write: causes++ === 0 ? '외주비가 30% 늘었다' : '외주비가 늘었다' } : defaultAnswer(r)
          const pick = applies.some((a) => a.id === r.id) ? 'no' : 'yes' // 처음엔 yes, 다시 물으면 no
          applies.push({ id: r.id, problems: r.problems, pick })
          return { requestId: r.id, pick }
        },
      ),
    )
    expect(applies.slice(0, 2)).toEqual([
      { id: applies[0]!.id, problems: ['p-op: 근거에 없는 숫자 "30%"'], pick: 'yes' },
      { id: applies[0]!.id, problems: ['p-op: 근거에 없는 숫자 "30%"'], pick: 'no' }, // yes를 받지 않고 같은 질문을 다시 냈다
    ])
  })

  it('반영 전 검수에 걸린 카드는 다시 고르기로 고쳐 반영한다', async () => {
    let causes = 0
    const asked: string[][] = []
    const { output } = await run(
      fakeDeps(
        {
          compose: async (s, ids) => [{ location: 'p-op', before: '', after: s.cause && 'written' in s.cause ? s.cause.written : '', basis: [], choiceIds: ids }],
          review: (lines) => lines.filter((l) => /30%/.test(l.after)).map((l) => `${l.location}: 근거에 없는 숫자 "30%"`),
        },
        (r) => {
          if (r.kind === 'apply') return (asked.push(r.problems), { requestId: r.id, pick: r.problems.length ? 'no' : 'yes' })
          if (r.kind === 'cause') return { requestId: r.id, write: causes++ === 0 ? '외주비가 30% 늘었다' : '외주비가 늘었다' }
          return defaultAnswer(r)
        },
      ),
    )
    expect(asked).toEqual([['p-op: 근거에 없는 숫자 "30%"'], []])
    expect(output).toBe('out.hwpx')
  })

  it('지난 분기 설명 줄은 그대로 두기·지우기·고쳐 쓰기를 묻고, 고쳐 쓴 줄이 검수에 걸리면 다시 묻는다', async () => {
    const old = (location: string, before: string, stale: string[] = []) => ({ location, before, draft: `${before} (초안)`, stale, basis: ['c1'] })
    const asked: LineRequest[] = []
    let patched: ChangeLine[] = []
    const deps = fakeDeps(
      {
        oldLines: () => [old('b1:l0', '- 전망 문장'), old('b1:l1', '- (YoY) 구독 +17%', ['지난 값 "+17%"']), old('b2:l0', '1) 각주')],
        review: (lines) => lines.filter((l) => l.after.includes('99')).map((l) => `${l.location}: 근거에 없는 숫자 "99"`),
        patch: async (l) => ((patched = l), 'out.hwpx'),
      },
      (r) => {
        if (r.kind !== 'line') return defaultAnswer(r)
        asked.push(r)
        if (r.location === 'b1:l0') return { requestId: r.id, pick: 'keep' }
        if (r.location === 'b1:l1') return { requestId: r.id, write: r.problems.length ? '(YoY) 구독 +18%' : '(YoY) 구독 +99%' }
        return { requestId: r.id, pick: 'delete' }
      },
    )
    const { output } = await run(deps)
    expect(output).toBe('out.hwpx')
    // 지난 값이 남은 줄은 그대로 둘 수 없다
    expect(asked.find((r) => r.location === 'b1:l1')!.options.map((o) => o.id)).toEqual(['delete'])
    expect(asked.filter((r) => r.location === 'b1:l1').map((r) => r.problems.length)).toEqual([0, 1])
    expect(asked.filter((r) => r.location === 'b1:l1')[1]!.draft).toBe('- (YoY) 구독 +99%') // 걸린 글을 초안으로 다시 보여 준다
    expect(patched.filter((l) => l.location.includes(':l')).map((l) => [l.location, l.after])).toEqual([
      ['b1:l1', '- (YoY) 구독 +18%'], // 글머리 표시를 붙인다
      ['b2:l0', ''], // 지운 줄
    ])
  })

  it('지난 값으로 짚은 글자("+2% YoY")가 고쳐 쓴 글에 남으면 숫자 검수를 통과해도 다시 묻는다', async () => {
    const asked: LineRequest[] = []
    let patched: ChangeLine[] = []
    const deps = fakeDeps(
      {
        oldLines: () => [{ location: 'b1', before: '매출 +2% YoY, -4.2% QoQ', draft: '매출 +2% YoY, +1.8% QoQ', stale: ['+2% YoY'], basis: [] }],
        patch: async (l) => ((patched = l), 'out.hwpx'),
      },
      (r) => {
        if (r.kind !== 'line') return defaultAnswer(r)
        asked.push(r)
        return { requestId: r.id, write: r.problems.length ? '매출 +1.8% QoQ' : r.draft }
      },
    )
    expect((await run(deps)).output).toBe('out.hwpx')
    expect(asked.map((r) => r.problems)).toEqual([[], ['b1: 지난 값 "+2% YoY"가 남아 있다']])
    expect(patched.find((l) => l.location === 'b1')?.after).toBe('매출 +1.8% QoQ') // 글머리표가 아닌 문단은 표시를 붙이지 않는다
  })

  it('지난 줄 질문은 비워 둘(skip) 수 없다', async () => {
    let first = true
    const asked: LineRequest[] = []
    const deps = fakeDeps({ oldLines: () => [{ location: 'b1:l0', before: '- 문장', draft: '- 문장', stale: [], basis: [] }] }, (r) => {
      if (r.kind !== 'line') return defaultAnswer(r)
      asked.push(r)
      return first ? ((first = false), { requestId: r.id, skip: true }) : { requestId: r.id, pick: 'keep' }
    })
    expect((await run(deps)).output).toBe('out.hwpx')
    expect(asked).toHaveLength(2)
  })

  it('해석 후보와 원인·전망 후보를 동시에 만든다', async () => {
    const started: string[] = []
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const deps = fakeDeps({
      interpret: async () => (started.push('interpret'), await gate, { op: [{ id: 'i1', label: '해석' }] }),
      findSources: async () => (started.push('sources'), await gate, { op: { cause: [], outlook: [] } }),
    })
    const done = run(deps)
    await tick()
    expect(started).toEqual(['interpret', 'sources'])
    release()
    expect((await done).output).toBe('out.hwpx')
  })

  it('결과 확인이 계속 틀리면 두 번 저장해 보고 실패로 끝난다', async () => {
    let patches = 0
    const { events } = await run(
      fakeDeps({ patch: async () => (patches++, 'out.hwpx'), verify: async () => ['23,300이 없다'] }),
    )
    expect(patches).toBe(2)
    expect(events.at(-1)).toMatchObject({ type: 'error', error: { code: 'VERIFY_FAILED' } })
  })

  it('멈추면 기다리던 선택이 풀리고 ABORTED로 끝난다', async () => {
    const controller = new AbortController()
    const broker = createChoiceBroker()
    const events: AgentEvent[] = []
    const done = runReport(fakeDeps({ ask: broker.ask }), (e) => events.push(e), controller.signal)
    await tick()
    expect(events.at(-1)?.type).toBe('wait')

    controller.abort()
    expect(await done).toBeNull()
    expect(events.at(-1)).toMatchObject({ type: 'error', step: 'choose', error: { code: 'ABORTED' } })
  })

  it('의존성이 던진 오류도 error 이벤트로 끝난다', async () => {
    const { events } = await run(fakeDeps({ read: async () => Promise.reject(new Error('파일 없음')) }))
    expect(events.at(-1)).toMatchObject({ type: 'error', step: 'read', error: { code: 'UNEXPECTED' } })
  })

  it('커서 이벤트는 단계에 맞는 에이전트로 나간다', async () => {
    const { events } = await run(fakeDeps())
    const agentsBy = (step: string) =>
      new Set(events.filter((e) => e.type === 'cursor' && e.step === step).map((e) => (e as { agent: string }).agent))
    expect(agentsBy('read')).toEqual(new Set(['find']))
    expect(agentsBy('candidates')).toEqual(new Set(['calc', 'find']))
    expect(agentsBy('choose')).toEqual(new Set(['edit', 'review'])) // 반영 전 검수
    expect(agentsBy('review')).toEqual(new Set(['review']))
  })
})

function tick() {
  return new Promise((r) => setTimeout(r, 0))
}
