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

type Answerer = (r: ChoiceRequest) => ChoiceAnswer | Promise<ChoiceAnswer>

/** 기본 답: op 카드만 쓰고, 문장만, 표현 A, 해석 첫 번째, 원인은 직접 쓰기, 전망은 비우기, 반영 */
const defaultAnswer: Answerer = (r) => {
  if (r.kind === 'data') return { requestId: r.id, picks: r.cards.filter((c) => c.id === 'op').map((c) => c.id) }
  if (r.kind === 'view') return { requestId: r.id, pick: 'text' }
  if (r.kind === 'apply') return { requestId: r.id, pick: 'yes' }
  if (r.kind === 'wording' || r.kind === 'interpretation') return r.options[0] ? { requestId: r.id, pick: r.options[0].id } : { requestId: r.id, skip: true }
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
    views: () => [
      { id: 'bar', label: '막대 비교', chart },
      { id: 'text', label: '문장만' },
    ],
    viewLine: (v, c, ids, at) => (v.chart ? { location: `${at ?? `p-${c.id}`}+view`, before: '', after: v.id, basis: [], choiceIds: ids } : null),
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

  it('편집 계획이 있으면 이야기 순서대로 묻고, 다루지 않는 카드는 묻지 않는다', async () => {
    const asked: string[] = []
    const plan = { stories: [{ title: '매출', cardIds: ['rev'], reason: '가장 큰 항목' }], skipped: [{ cardId: 'op', reason: '작다' }], requests: [] }
    const { events } = await run(
      fakeDeps({ plan: async () => plan }, (r) => (r.kind === 'data' && asked.push(...r.cards.map((c) => c.id)), defaultAnswer(r))),
    )
    expect(asked).toEqual(['rev'])
    expect(events.find((e) => e.type === 'plan')).toMatchObject({ step: 'plan', agent: 'editor', plan })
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
    expect(wait).toMatchObject({ type: 'wait', step: 'choose', request: { kind: 'data' } })
    expect(events.some((e) => e.type === 'step' && e.step === 'changes')).toBe(false)

    // 이후 질문은 기본 답으로 받는다
    broker.answer({ requestId: (wait as { request: ChoiceRequest }).request.id, picks: [] })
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

  it('문장도 그래프·표도 고르지 않으면 그 이야기는 다루지 않는다', async () => {
    let patched: ChangeLine[] = []
    const answer: Answerer = (r) => (r.kind === 'wording' ? { requestId: r.id, skip: true } : defaultAnswer(r))
    const { events } = await run(fakeDeps({ patch: async (l) => ((patched = l), 'out.hwpx') }, answer))
    expect(events.some((e) => e.type === 'wait' && e.request.kind === 'apply')).toBe(false)
    expect(patched.map((l) => l.location)).toEqual(['table'])
  })

  it('그래프만 고르고 문장을 비우면 문장 없이 그래프를 반영할지 묻는다', async () => {
    const seen: ChoiceRequest[] = []
    const answer: Answerer = (r) => {
      seen.push(r)
      if (r.kind === 'view') return { requestId: r.id, pick: 'bar' }
      if (r.kind === 'wording') return { requestId: r.id, skip: true }
      return defaultAnswer(r)
    }
    await run(fakeDeps({}, answer))
    expect(seen.map((r) => r.kind)).toEqual(['data', 'view', 'wording', 'apply', 'data'])
    expect(seen[3]).toMatchObject({ kind: 'apply', lines: [{ location: 'p-op+view', after: 'bar' }], view: { id: 'bar' } })
  })

  it('문장과 그래프를 고르면 그래프 줄이 문장 바로 뒤에 붙어 저장까지 간다', async () => {
    let patched: ChangeLine[] = []
    const answer: Answerer = (r) => (r.kind === 'view' ? { requestId: r.id, pick: 'bar' } : defaultAnswer(r))
    await run(fakeDeps({ patch: async (l) => ((patched = l), 'out.hwpx') }, answer))
    expect(patched.map((l) => l.location)).toEqual(['table', 'p-op', 'p-op+view'])
  })

  it('넣을 수 있는 것이 문장뿐이면 보여주기를 묻지 않는다', async () => {
    const { events } = await run(fakeDeps({ views: () => [{ id: 'text', label: '문장만' }] }))
    expect(events.some((e) => e.type === 'wait' && e.request.kind === 'view')).toBe(false)
    expect(events.at(-1)?.type).toBe('done')
  })

  it('데이터를 여러 개 고르면 표현 후보를 모두 보여주고, 고른 표현의 카드로 문장을 만든다', async () => {
    const composed: string[] = []
    const plan = { stories: [{ title: '이익과 매출', cardIds: ['op', 'rev'], reason: '' }], skipped: [], requests: [] }
    const answer: Answerer = (r) => {
      if (r.kind === 'data') return { requestId: r.id, picks: ['op', 'rev'] }
      if (r.kind === 'wording') return { requestId: r.id, pick: 'rev/A' }
      return defaultAnswer(r)
    }
    const { events } = await run(
      fakeDeps(
        {
          plan: async () => plan,
          wordings: (c) => [{ id: `${c.id}/A`, label: `${c.title} 문장` }],
          compose: async (s, ids) => (composed.push(s.card.id), [{ location: `p-${s.card.id}`, before: '', after: s.card.title, basis: [], choiceIds: ids }]),
        },
        answer,
      ),
    )
    const wording = events.find((e) => e.type === 'wait' && e.request.kind === 'wording')
    expect(wording).toMatchObject({ request: { options: [{ id: 'op/A+rev/A', label: '영업이익 전분기 대비 -38.2% 문장 매출 전분기 대비 +1.8% 문장' }, { id: 'op/A' }, { id: 'rev/A' }] } })
    expect(composed).toEqual(['rev'])
  })

  it('같은 항목의 데이터를 이으면 뒤 문장은 주어와 숫자를 빼고 잇는다', async () => {
    const plan = { stories: [{ title: '미디어', cardIds: ['op', 'rev'], reason: '' }], skipped: [], requests: [] }
    const said: Record<string, string[]> = { op: ['미디어는 38.9% 감소한 55십억원입니다.', '미디어는 감소했습니다.'], rev: ['미디어는 4분기 연속 감소해 55십억원입니다.', '미디어는 4분기 연속 감소했습니다.'] }
    const answer: Answerer = (r) => (r.kind === 'data' ? { requestId: r.id, picks: ['op', 'rev'] } : defaultAnswer(r))
    const { events } = await run(fakeDeps({ plan: async () => plan, wordings: (c) => said[c.id]!.map((label, i) => ({ id: `${c.id}/${'AB'[i]}`, label })) }, answer))
    const wording = events.find((e) => e.type === 'wait' && e.request.kind === 'wording')
    const first = wording?.type === 'wait' && 'options' in wording.request ? wording.request.options?.[0] : undefined
    expect(first).toMatchObject({ id: 'op/A+rev/B', label: '미디어는 38.9% 감소한 55십억원입니다. 4분기 연속 감소했습니다.' })
  })

  it('데이터 질문에 없는 카드를 고르면 다시 묻는다', async () => {
    let tries = 0
    const answer: Answerer = (r) => (r.kind === 'data' && tries++ === 0 ? { requestId: r.id, picks: ['없음'] } : defaultAnswer(r))
    const { events } = await run(fakeDeps({}, answer))
    expect(events.filter((e) => e.type === 'wait' && e.request.kind === 'data')).toHaveLength(3)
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

  it('지난 분기 설명 줄 지우기는 표 숫자처럼 묻지 않고 들어간다', async () => {
    let patched: ChangeLine[] = []
    const cleared: ChangeLine = { location: 'b2:l0', before: '1) 각주', after: '', basis: [], choiceIds: [] }
    const deps = fakeDeps({ tableLines: () => [cleared], patch: async (l) => ((patched = l), 'out.hwpx') })
    expect((await run(deps)).output).toBe('out.hwpx')
    expect(patched).toContainEqual(cleared)
  })

  it('수치 파일에 값이 없어 비울 칸은 사람에게 묻는다. 숫자가 아닌 답은 다시 묻고, 적은 값은 그 글이 근거다', async () => {
    let patched: ChangeLine[] = []
    const blanks: ChangeLine[] = ['b3:r2:c1', 'b3:r3:c1'].map((location) => ({ location, before: '472', after: '', basis: [], choiceIds: [] }))
    const fills: ChoiceRequest[] = []
    const answers = ['모름', '481']
    const deps = fakeDeps(
      { tableLines: () => blanks.map((b) => ({ ...b })), cellName: (loc) => `영업비용 · ${loc}`, patch: async (l) => ((patched = l), 'out.hwpx') },
      (r) => (r.kind === 'fill' ? (fills.push(r), r.location === 'b3:r2:c1' ? { requestId: r.id, write: answers.shift()! } : { requestId: r.id, skip: true }) : defaultAnswer(r)),
    )
    expect((await run(deps)).output).toBe('out.hwpx')
    expect(fills.map((r) => r.kind === 'fill' && [r.location, r.label])).toEqual([['b3:r2:c1', '영업비용 · b3:r2:c1'], ['b3:r2:c1', '영업비용 · b3:r2:c1'], ['b3:r3:c1', '영업비용 · b3:r3:c1']])
    expect(patched).toContainEqual({ ...blanks[0], after: '481', basis: ['사람이 적은 값 481'] })
    expect(patched).toContainEqual(blanks[1]) // 비워 둔 칸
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
