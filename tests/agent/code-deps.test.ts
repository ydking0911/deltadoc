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

/** 쓸 카드 ID와 표현(A/B). 나머지는 빼고, 문장만, 해석·원인·전망은 비운다 */
const answers = (pick: Record<string, 'A' | 'B'>) => (r: ChoiceRequest): ChoiceAnswer => {
  // 고른 카드는 그 항목 이름이 든 절의 자리, 없으면 첫 자리에 놓는다
  if (r.kind === 'place') return { requestId: r.id, place: r.cards.filter((c) => c.id in pick).map((c) => ({ cardId: c.id, location: (r.slots.find((x) => x.before.includes(c.id.slice(c.id.indexOf(':') + 1))) ?? r.slots.find((x) => x.label.includes(c.id.slice(c.id.indexOf(':') + 1))) ?? r.slots[0])!.location })) }
  if (r.kind === 'view') return { requestId: r.id, pick: r.options.some((o) => o.id === 'text') ? 'text' : 'same' } // 표·차트 블록은 같은 모양으로
  if (r.kind === 'apply') return { requestId: r.id, pick: 'yes' }
  // 고른 카드들의 표현이 모두 맞는 후보 중 가장 많이 합친 것
  if (r.kind === 'wording') {
    const fits = r.options.filter((o) => o.id.split('+').every((part) => pick[part.slice(0, part.lastIndexOf('/'))] === part.slice(part.lastIndexOf('/') + 1)))
    return { requestId: r.id, pick: fits.sort((a, b) => b.id.split('+').length - a.id.split('+').length)[0]!.id }
  }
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
    expect(events.filter((e) => e.type === 'card')).toHaveLength(21) // 정답 19개 + 지난 보고서에 문장이 있는 영업수익 + 지난 보고서에 없는 기타수익
  })

  it('HWPX는 그래프 후보가 없어 그래프·표를 묻지 않고, 표는 같은 모양으로 채워 블록 수가 그대로다', async () => {
    const asked: string[] = []
    const pick = answers({ 'qoq:영업수익': 'A', 'qoq:영업이익': 'A' })
    const { output, saved } = await run({}, q3, {}, (r) => (asked.push(r.kind === 'view' && r.location ? 'block' : r.kind), pick(r)))
    expect(output).toBe('out.hwpx')
    expect(asked).not.toContain('view')
    expect(asked).not.toContain('block') // 그래프 후보가 없으니 표는 묻지 않고 채운다
    expect(blocks(saved)).toHaveLength(blocks(q3).length)
  })

  it('이익률 카드도 고르면 영업이익 문단에 이어 쓴다', async () => {
    const { saved } = await run({ 'qoq:영업수익': 'B', 'qoq:영업이익': 'A', 'margin:영업이익': 'A' })
    expect(blocks(saved)).toContain('영업이익은 전분기 대비 38.2% 감소한 23,300백만원입니다. 영업이익률은 7.2%에서 4.4%로 2.8%p 하락했습니다.')
    expect(blocks(saved)).toContain('영업수익은 전분기 대비 증가했습니다.')
  })

  it('고르지 않은 이야기의 지난 문장은 숫자와 증가·감소를 이번 값으로 바꾼다', async () => {
    const { output, saved } = await run({ 'qoq:영업이익': 'A' })
    expect(output).toBe('out.hwpx')
    expect(blocks(saved)).toContain('영업수익은 전분기 대비 1.8% 증가한 529,500백만원입니다.')
  })

  it('직접 쓴 원인의 틀린 숫자는 반영 전에 잡히고, 다시 고르면 저장된다 (12-11 기준)', async () => {
    const problems: string[][] = []
    let causes = 0
    const { output, saved } = await run({}, q3, {}, (r) => {
      if (r.kind === 'apply') return (problems.push(r.problems), { requestId: r.id, pick: r.problems.length ? 'no' : 'yes' })
      if (r.kind === 'cause' && r.cardId === 'qoq:영업이익') return { requestId: r.id, write: causes++ === 0 ? '외주 개발비가 2,400백만원 늘었습니다.' : '외주 개발비가 늘었습니다.' }
      return answers({ 'qoq:영업수익': 'A', 'qoq:영업이익': 'A' })(r)
    })
    expect(problems).toContainEqual(['b6: 근거에 없는 숫자 "2,400"']) // 위에서부터 묻으므로 영업수익(b5) 다음이다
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

describe('codeDeps LLM 자리 (가짜 LLM)', () => {
  const basis = ['rate:영업이익:3Q→4Q']
  const proposeInterpretations = async () => ({
    'qoq:영업이익': [
      { label: '영업이익은 38.2% 줄었습니다.', basis },
      { label: '영업이익이 늘었습니다.', basis }, // 방향이 틀림
      { label: '영업이익은 40% 줄었습니다.', basis }, // 근거에 없는 숫자
    ],
  })
  /** 영업이익 카드만 A로 넣고, 해석은 AI 후보를 고른다. 해석 질문의 선택지를 모은다 */
  const pickAi = (seen: ChoiceRequest[]) => (r: ChoiceRequest): ChoiceAnswer => {
    seen.push(r)
    const ai = r.kind === 'interpretation' && r.options.find((o) => o.ai)
    if (ai) return { requestId: r.id, pick: ai.id }
    return answers({ 'qoq:영업수익': 'A', 'qoq:영업이익': 'A' })(r)
  }

  it('해석 후보는 코드 검사를 통과한 것만 "AI 후보"로 붙고, 버린 것은 이유와 함께 남는다', async () => {
    const seen: ChoiceRequest[] = []
    const dropped: string[] = []
    const { saved } = await run({}, q3, { proposeInterpretations, onDropped: (_, d) => dropped.push(...d.map((x) => x.reason)) }, pickAi(seen))
    const q = seen.find((r) => r.kind === 'interpretation' && r.cardId === 'qoq:영업이익')
    expect(q && 'options' in q && q.options!.filter((o) => o.ai).map((o) => o.label)).toEqual(['영업이익은 38.2% 줄었습니다.'])
    expect(dropped).toEqual([expect.stringContaining('방향'), expect.stringContaining('40%')])
    expect(saved).toContain('영업이익은 전분기 대비 38.2% 감소한 23,300백만원입니다. 영업이익은 38.2% 줄었습니다.')
  })

  it('다듬은 문단은 검사를 통과하면 쓰고, 고른 문장에 없는 숫자가 붙으면 이은 그대로 쓴다', async () => {
    const polished = '영업이익은 전분기 대비 38.2% 감소한 23,300백만원으로, 38.2% 줄었습니다.'
    const good = await run({}, q3, { proposeInterpretations, polish: async () => polished }, pickAi([]))
    expect(good.saved).toContain(polished)
    const dropped: string[] = []
    const bad = await run({}, q3, { proposeInterpretations, polish: async () => `${polished} 인건비는 15% 늘었습니다.`, onDropped: (_, d) => dropped.push(...d.map((x) => x.reason)) }, pickAi([]))
    expect(bad.saved).toContain('영업이익은 전분기 대비 38.2% 감소한 23,300백만원입니다. 영업이익은 38.2% 줄었습니다.')
    expect(dropped).toContain('고른 문장에 없는 숫자 "15%"')
  })

  it('수치 파일에 없는 기간의 칸은 묻고, 적은 값은 수치에 넣어 다시 계산한다 (첫 항목에 빈 기간이 있어도)', async () => {
    const gap = { ...input, items: input.items.map((s, i) => (i === 0 ? { ...s, periods: s.periods.filter((p) => p.label !== '2Q') } : s)) }
    const report = '# 실적\n\n| 항목 | 1분기 | 2분기 | 3분기 |\n| --- | --- | --- | --- |\n| 영업수익 | 510,000 | 542,300 | 520,100 |\n| 영업이익 | 40,000 | 38,400 | 37,700 |\n'
    const fills: string[] = []
    let lines: { location: string; after: string; basis: string[] }[] = []
    let saved = ''
    const deps = codeDeps({
      read: async () => ({ numbers: gap, report, memo: '' }),
      aliases,
      thresholds,
      ask: async (r) => (r.kind === 'fill' ? (fills.push(r.label), { requestId: r.id, write: '542,300' }) : answers({})(r)),
      patch: async (md, l) => ((saved = md), (lines = l), 'out.hwpx'),
      reread: async () => saved,
    })
    expect(await runReport(deps, () => {})).toBe('out.hwpx')
    expect(fills).toEqual(['실적 · 영업수익 · 2분기'])
    expect(saved).toContain('| 영업수익 | 542,300 | 520,100 | 529,500 |')
    expect(lines.find((l) => l.location === 'b1:r2:c1')?.basis).toEqual(['value:영업수익:2Q'])
  })

  it('항목 짝 후보는 두 이름이 원문에 있고 짝이 비어 있을 때만 받는다', async () => {
    const asked: string[][] = []
    const deps = codeDeps({
      read: async () => ({ numbers: input, report: q3.replaceAll('영업수익', '매출') }),
      aliases: [], // 이름 짝 없이: 매출은 코드로 못 맞춘다
      thresholds,
      ask: async (r) => ({ requestId: r.id, skip: true }),
      patch: async () => '',
      reread: async () => '',
      proposePairs: async (numbers, report) => (asked.push(numbers, report), [{ numbers: '영업수익', report: '매출' }, { numbers: '영업비용', report: '매출' }, { numbers: '없는 항목', report: '매출' }, { numbers: '영업수익', report: '보고서에 없는 이름' }]),
    })
    const m = await deps.match(await deps.read())
    expect(asked[1]).toEqual(['매출'])
    expect(asked[0]).not.toContain('영업이익') // 이미 짝이 있는 항목은 넘기지 않는다
    expect(m.pairs.filter((p) => p.how === 'llm')).toEqual([{ numbers: '영업수익', report: '매출', how: 'llm' }])
  })

})

describe('④는 ②의 양식에 채운다', () => {
  const report = q3
    .replace('## 1. 손익 요약', '2024. 10. 30 | 한빛 IR\n\n본 자료는 2024년 3분기 기준입니다.\n\n## 1. 손익 요약')
    .replace('영업이익은 37,700백만원으로 전분기와 비슷한 수준입니다.', '영업이익은 37,700백만원으로 전분기와 비슷한 수준입니다.\n\n- 영업이익은 비용 절감 효과로 개선되었습니다.')

  it('지난 설명 칸은 그 항목의 이번 사실 문장으로, 발표일은 물어서, 기간 이름은 이번 기간으로 바꾸고 블록 수를 지킨다', async () => {
    const fills: string[] = []
    const { saved } = await run({}, report, {}, (r) => {
      if (r.kind === 'fill') return (fills.push(r.label), { requestId: r.id, write: '2025. 1. 30' })
      return answers({})(r)
    })
    const bs = blocks(saved)
    expect(fills).toEqual(['발표일'])
    expect(bs).toHaveLength(blocks(report).length)
    expect(bs).toContain('2025. 1. 30 | 한빛 IR')
    expect(bs).toContain('본 자료는 2024년 4분기 기준입니다.')
    // 판단이 담긴 지난 설명 두 칸("비슷한 수준", "개선")은 비우지 않고 영업이익의 이번 사실 문장으로 채운다. 글머리표는 지킨다
    expect(bs).toContain('영업이익률은 7.2%에서 4.4%로 2.8%p 하락했습니다.')
    expect(bs).toContain('- 영업이익은 전분기 대비 38.2% 감소한 23,300백만원입니다.')
  })

  it('채우지 못한 글 칸은 그 쪽 항목의 이번 분기 메모 후보를 선택지로 묻고, 고르면 출처와 함께 그 칸에 들어간다', async () => {
    const md = q3.replace('영업이익은 37,700백만원으로 전분기와 비슷한 수준입니다.', '영업이익은 37,700백만원으로 전분기와 비슷한 수준입니다.\n\n- 계절적 비수기 효과')
    const offered: string[] = []
    const { saved } = await run({}, md, { proposeSources: async () => sources.candidates }, (r) => {
      if (r.kind === 'fill' && r.options?.length) return (offered.push(`${r.label} | ${r.options.map((o) => o.label).join(' / ')}`), { requestId: r.id, pick: r.options[0]!.id })
      return answers({})(r)
    })
    expect(offered).toEqual(['2. 주요 내용 · 글 칸 | 신규 사업 준비로 외주 개발비가 늘었습니다. / 신작 출시는 내년 상반기로 미뤄졌습니다.'])
    expect(blocks(saved)).toContain('- 신규 사업 준비로 외주 개발비가 늘었습니다.')
    expect(blocks(saved)).toHaveLength(blocks(md).length)
  })
})

