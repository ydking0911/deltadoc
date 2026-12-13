import { describe, expect, it } from 'vitest'
import { createChoiceBroker } from '../../src/agent/choice-broker'
import { runReport, type Deps } from '../../src/agent/run-report'
import type { AgentEvent } from '../../src/shared/agent-events'
import type { ChangeLine } from '../../src/shared/changes'
import type { ChartSpec } from '../../src/shared/charts'
import type { Card, ChoiceAnswer, ChoiceRequest } from '../../src/shared/choices'

const chart: ChartSpec = { kind: 'bar-compare', title: '', series: [] }
const cards: Card[] = [
  { id: 'qoq:영업이익', agent: 'calc', title: '영업이익 전분기 대비 -38.2%', evidence: ['opIncome'], chart },
  { id: 'qoq:매출', agent: 'calc', title: '매출 전분기 대비 +1.8%', evidence: ['revenue'], chart },
]
const line = (location: string, before: string, after: string, basis: string[] = []): ChangeLine => ({ location, before, after, basis, choiceIds: [] })
// b1: 숫자를 바꾼 문장, b2: 지난 설명을 비운 칸, b3: 표 (바뀐 칸 하나, 값이 없는 칸 하나)
const lines = (): ChangeLine[] => [
  line('b3:r1:c1', '37,700', '23,300', ['c1']),
  line('b3:r1:c2', '472', ''),
  line('b1', '영업이익은 37,700입니다.', '영업이익은 23,300입니다.', ['c1']),
  line('b2', '- 지난 분기 설명', ''),
]

type Answerer = (r: ChoiceRequest) => ChoiceAnswer | Promise<ChoiceAnswer>

/** 기본 답: 영업이익 카드를 b2 자리에 놓고, 문장만, 첫 표현, 해석·원인·전망은 비우고 반영. 빈 칸은 비워 두기 */
const defaultAnswer: Answerer = (r) => {
  if (r.kind === 'place') return { requestId: r.id, place: [{ cardId: 'qoq:영업이익', location: 'b2' }] }
  if (r.kind === 'view') return { requestId: r.id, pick: r.options.some((o) => o.id === 'same') ? 'same' : r.options.at(-1)!.id }
  if (r.kind === 'wording') return { requestId: r.id, pick: r.options[0]!.id }
  if (r.kind === 'apply') return { requestId: r.id, pick: 'yes' }
  return { requestId: r.id, skip: true }
}

const slots = [
  { location: 'b2', label: '주요 내용', before: '- 지난 분기 설명' },
  { location: 'b5+자리', label: '전망', before: '' },
]

function fakeDeps(over: Partial<Deps<{ rows: string[] }, null, null>> = {}, answer: Answerer = defaultAnswer) {
  const deps: Deps<{ rows: string[] }, null, null> = {
    read: async () => ({ rows: ['revenue', 'opIncome'] }),
    match: async () => null,
    calculate: () => null,
    findPatterns: () => cards,
    interpret: async () => ({}),
    findSources: async () => ({}),
    wordings: (c) => [{ id: `${c.id}/A`, label: `${c.title}입니다.`, basis: ['c1'] }],
    views: () => [{ id: 'bar', label: '막대', chart }, { id: 'text', label: '문장만' }],
    viewLine: (v, c, ids, at) => (v.chart ? { ...line(`${/^b\d+/.exec(at!)![0]}+그래프#보여주기`, '', v.id), choiceIds: ids } : null),
    tableLines: lines,
    slots: () => slots,
    cellName: (loc) => `이름 ${loc}`,
    compose: async (s, ids) => [{ location: 'b9+아무데나', before: '', after: s.wording && 'option' in s.wording ? s.wording.option.label : '', basis: ['c1'], choiceIds: ids }],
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

const asked = (events: AgentEvent[]) => events.flatMap((e) => (e.type === 'wait' ? [`${e.request.kind}${'location' in e.request ? ` ${e.request.location}` : ''}`] : []))

describe('runReport', () => {
  it('데이터를 고르고 양식의 자리에 놓은 뒤, 맨 위부터 그 자리의 그래프·표·문장과 빈 칸을 묻는다', async () => {
    const { output, events } = await run(fakeDeps())
    expect(output).toBe('out.hwpx')
    expect(asked(events)).toEqual(['place', 'view', 'wording', 'interpretation', 'cause', 'outlook', 'apply', 'fill b3:r1:c2'])
    const place = events.find((e) => e.type === 'wait' && e.request.kind === 'place') as { request: Extract<ChoiceRequest, { kind: 'place' }> }
    expect(place.request.slots).toEqual(slots)
    expect(place.request.cards.map((c) => c.id)).toEqual(['qoq:영업이익', 'qoq:매출'])
  })

  it('놓은 자리에 문장이 들어가고(자동 줄을 덮는다), 그래프는 그 자리 뒤에 붙는다', async () => {
    let patched: ChangeLine[] = []
    const answer: Answerer = (r) => (r.kind === 'view' && !r.location ? { requestId: r.id, pick: 'bar' } : defaultAnswer(r))
    await run(fakeDeps({ patch: async (l) => ((patched = l), 'out.hwpx') }, answer))
    expect(patched.find((l) => l.location === 'b2')).toMatchObject({ before: '- 지난 분기 설명', after: '영업이익 전분기 대비 -38.2%입니다.' })
    expect(patched.map((l) => l.location)).toContain('b2+그래프#보여주기')
  })

  it('한 자리에 둘 이상 놓으면 함께 묻고, 아무 데도 놓지 않으면 이야기를 묻지 않는다', async () => {
    const both: Answerer = (r) => (r.kind === 'place' ? { requestId: r.id, place: cards.map((c) => ({ cardId: c.id, location: 'b5+자리' })) } : defaultAnswer(r))
    const one = await run(fakeDeps({}, both))
    const wording = one.events.find((e) => e.type === 'wait' && e.request.kind === 'wording') as unknown as { request: { options: { label: string }[] } }
    expect(wording.request.options[0]!.label).toBe('영업이익 전분기 대비 -38.2%입니다. 매출 전분기 대비 +1.8%입니다.')
    const none = await run(fakeDeps({}, (r) => (r.kind === 'place' ? { requestId: r.id, place: [] } : defaultAnswer(r))))
    expect(asked(none.events)).toEqual(['place', 'fill b2', 'fill b3:r1:c2']) // 데이터를 놓지 않은 설명 칸은 빈 칸으로 묻는다
  })

  it('자리 목록에 없는 곳이나 없는 카드를 놓으면 다시 묻는다', async () => {
    let tries = 0
    const answer: Answerer = (r) => (r.kind === 'place' && tries++ === 0 ? { requestId: r.id, place: [{ cardId: 'qoq:영업이익', location: 'b7' }] } : defaultAnswer(r))
    const { events } = await run(fakeDeps({}, answer))
    expect(asked(events).filter((a) => a === 'place')).toHaveLength(2)
  })

  it('표·차트 블록은 이번 값과 그래프 후보를 보이고, 고른 뒤에 채운다. 다른 그래프를 고르면 그 블록 뒤에 붙는다', async () => {
    let patched: ChangeLine[] = []
    const answer: Answerer = (r) => (r.kind === 'view' && r.location ? { requestId: r.id, pick: r.options[1]!.id } : defaultAnswer(r))
    const { events } = await run(fakeDeps({ patch: async (l) => ((patched = l), 'out.hwpx'), slotItems: () => ['영업이익'] }, answer))
    const ask = events.find((e) => e.type === 'wait' && e.request.kind === 'view' && e.request.location === 'b3') as unknown as { request: { label: string; options: { id: string; table?: string[][] }[] } }
    expect(ask.request.label).toBe('이름 b3')
    expect(ask.request.options.map((o) => o.id)).toEqual(['same', 'bar'])
    expect(ask.request.options[0]!.table).toEqual([['칸', '지난', '이번'], ['이름 b3:r1:c1', '37,700', '23,300'], ['이름 b3:r1:c2', '472', '(값 없음)']])
    const fill = events.findIndex((e) => e.type === 'fill' && e.upTo === 4)
    expect(fill).toBeGreaterThan(events.indexOf(ask as unknown as AgentEvent)) // 고른 뒤에 채운다
    expect(patched.map((l) => l.location)).toEqual(expect.arrayContaining(['b3:r1:c1', 'b3+그래프#보여주기']))
  })

  it('화면은 fill 이벤트로 위에서부터 채운다', async () => {
    const { events } = await run(fakeDeps())
    const fills = events.flatMap((e) => (e.type === 'fill' ? [e.upTo] : []))
    expect(fills).toEqual([2, 3, 0, 4, Number.MAX_SAFE_INTEGER]) // b1, b2(자리), 반영한 줄, b3, 끝
  })

  it('반영 전 검수에 걸리면 그 자리를 다시 묻는다', async () => {
    let applies = 0
    const review = (ls: ChangeLine[]) => (applies === 0 ? ls.filter((l) => l.location === 'b2').map((l) => `b2: 근거에 없는 숫자`) : [])
    const answer: Answerer = (r) => (r.kind === 'apply' ? (applies++, r.problems.length ? { requestId: r.id, pick: 'no' } : { requestId: r.id, pick: 'yes' }) : defaultAnswer(r))
    const { events } = await run(fakeDeps({ review }, answer))
    expect(asked(events).filter((a) => a === 'apply')).toHaveLength(2)
    expect(events.at(-1)?.type).toBe('done')
  })

  it('빈 표 칸에 적은 값은 수치에 넣고 다시 계산한다. 숫자가 아닌 답은 다시 묻는다', async () => {
    let patched: ChangeLine[] = []
    const answers = ['모름', '481']
    const answer: Answerer = (r) => (r.kind === 'fill' ? { requestId: r.id, write: answers.shift()! } : defaultAnswer(r))
    let recalculated = false
    const deps = fakeDeps(
      {
        tableLines: () => (recalculated ? [line('b3:r1:c1', '37,700', '23,300', ['c1']), line('b3:r1:c2', '472', '481', ['c2'])] : lines()),
        addValues: (m) => ((recalculated = true), { matched: m, left: [] }),
        patch: async (l) => ((patched = l), 'out.hwpx'),
      },
      answer,
    )
    const { events } = await run(deps)
    expect(asked(events).filter((a) => a.startsWith('fill'))).toHaveLength(2)
    expect(patched.filter((l) => l.location.startsWith('b3')).map((l) => l.after)).toEqual(['23,300', '481'])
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
    expect(events.at(-1)).toMatchObject({ type: 'wait', step: 'choose', request: { kind: 'place' } })
    expect(events.some((e) => e.type === 'step' && e.step === 'changes')).toBe(false)
    for (let i = 0; i < 30 && !events.some((e) => e.type === 'done'); i++) {
      const last = events.at(-1)
      if (last?.type === 'wait') broker.answer(await defaultAnswer(last.request))
      await tick()
    }
    expect(await done).toBe('out.hwpx')
  })

  it('해석 후보와 원인·전망 후보를 동시에 만든다', async () => {
    const started: string[] = []
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const deps = fakeDeps({
      interpret: async () => (started.push('interpret'), await gate, {}),
      findSources: async () => (started.push('sources'), await gate, {}),
    })
    const done = run(deps)
    await tick()
    expect(started).toEqual(['interpret', 'sources'])
    release()
    expect((await done).output).toBe('out.hwpx')
  })

  it('결과 확인이 계속 틀리면 두 번 저장해 보고 실패로 끝난다', async () => {
    let patches = 0
    const { events } = await run(fakeDeps({ patch: async () => (patches++, 'out.hwpx'), verify: async () => ['23,300이 없다'] }))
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
})

function tick() {
  return new Promise((r) => setTimeout(r, 0))
}
