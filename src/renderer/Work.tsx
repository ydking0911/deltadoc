// ② 작업 화면 (기획서 v0.2 4절). 왼쪽 원본 수치, 가운데 고치는 중인 보고서와 메모, 오른쪽 결정(지금 묻는 카드 하나와 대기 목록).
// 실행기가 내는 이벤트로 에이전트 커서를 움직인다. 고르는 것은 사용자뿐이고, 고른 것만 보고서에 들어간다.
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { bridge } from '@bridge'
import type { CalcResult } from '../core/calculate'
import type { CellSheet as Sheet } from '../core/read-numbers'
import { mergeLines } from '../core/report-lines'
import { VIEW_TAG } from '../core/view-options'
import { ChartView } from './charts/ChartView'
import { DARK } from './charts/to-echarts'
import { ReportDoc } from './ReportDoc'
import { AGENTS, Shell, tint } from './ui'
import type { AgentEvent, AgentName, StepName } from '../shared/agent-events'
import type { ChangeLine } from '../shared/changes'
import type { Card, ChoiceRequest, EditPlan, Option } from '../shared/choices'
import type { SourceRef } from '../shared/sources'
import type { Loaded, RunHandle, RunOutput } from '../shared/run'

const STEPS: Record<StepName, string> = {
  read: '읽기', match: '항목 맞추기', calc: '계산', candidates: '후보 만들기', plan: '편집 계획', choose: '고르기',
  changes: '수정 목록', review: '검수', patch: '문서 고치기', verify: '결과 확인',
}
const ORDER = Object.keys(STEPS) as StepName[]
/** 단계마다 일하는 쪽. 고르기는 사용자다 */
const STEP_AGENT: Record<StepName, AgentName | 'me'> = {
  read: 'find', match: 'find', calc: 'calc', candidates: 'calc', plan: 'editor', choose: 'me', changes: 'edit', review: 'review', patch: 'edit', verify: 'review',
}
const DOING: Partial<Record<StepName, string>> = {
  read: '수치 파일과 지난 보고서를 읽고 있습니다',
  match: '수치 파일의 항목과 보고서의 항목을 맞추고 있습니다',
  calc: '증감, 증감률, 이익률을 계산하고 있습니다',
  candidates: '패턴 규칙을 돌려 후보 카드를 만들고 있습니다',
  plan: '편집장이 다룰 이야기와 순서를 정하고 있습니다',
  choose: '다음 질문을 준비하고 있습니다',
  changes: '표의 숫자와 고른 문장으로 수정 목록을 만들고 있습니다',
  review: '보고서의 숫자를 계산 결과와 대조하고 있습니다',
  patch: '보고서 사본에 반영하고 있습니다',
  verify: '저장한 결과를 다시 읽어 대조하고 있습니다',
}

type Answer = { pick: string } | { picks: string[] } | { write: string } | { skip: true } | { place: { cardId: string; location: string }[] }

interface State {
  step: StepName
  cursors: Partial<Record<AgentName | 'me', string>> // 'panel:target'
  /** 지금 할 일이 배정된 에이전트. 커서는 이 에이전트만 보인다 (단계의 담당 + 그 단계에서 움직인 에이전트) */
  active: AgentName[]
  /** 이 앞 블록까지 채웠다 */
  upTo: number
  last: string // 에이전트 커서가 마지막으로 간 곳. 패널을 따라 넘긴다
  visited: Record<string, AgentName> // 'table:영업이익' → 마지막으로 본 에이전트
  cards: Card[]
  decided: Record<string, boolean> // 카드 ID → 넣기로 했는지
  request: ChoiceRequest | null
  approved: ChangeLine[]
  problems: { attempt: number; problems: string[] }[]
  plan: EditPlan | null
}
const init: State = { step: 'read', active: ['find'], upTo: 0, cursors: {}, last: '', visited: {}, cards: [], decided: {}, request: null, approved: [], problems: [], plan: null }

function reduce(s: State, e: AgentEvent | { type: 'approved'; lines: ChangeLine[] } | { type: 'answered'; decided?: Record<string, boolean> }): State {
  switch (e.type) {
    case 'step': {
      // 단계가 바뀌면 그 단계 담당만 남긴다. 고르기는 사람 차례라 에이전트 커서가 없다
      const owner = STEP_AGENT[e.step]
      return { ...s, step: e.step, active: owner === 'me' ? [] : [owner] }
    }
    case 'cursor': {
      const key = `${e.where.panel}:${e.where.target ?? ''}`
      return { ...s, last: key, active: s.active.includes(e.agent) ? s.active : [...s.active, e.agent], cursors: { ...s.cursors, [e.agent]: key }, visited: { ...s.visited, [key]: e.agent } }
    }
    case 'fill': {
      const key = e.target ? `report:${e.target}` : s.cursors[e.agent] ?? ''
      return { ...s, upTo: Math.max(s.upTo, e.upTo), approved: e.lines ? [...s.approved, ...e.lines] : s.approved, last: key || s.last, active: s.active.includes(e.agent) ? s.active : [...s.active, e.agent], cursors: { ...s.cursors, [e.agent]: key } }
    }
    case 'plan':
      return { ...s, plan: e.plan }
    case 'card':
      return { ...s, cards: [...s.cards, e.card] }
    case 'wait':
      return { ...s, request: e.request, active: [] } // 사람이 고르는 동안 에이전트는 쉰다. 사람은 자기 마우스가 있어 '나' 커서는 두지 않는다
    case 'answered':
      return { ...s, request: null, decided: { ...s.decided, ...e.decided } }
    case 'approved':
      return { ...s, approved: [...s.approved, ...e.lines] }
    case 'review-failed':
      return { ...s, problems: [...s.problems, { attempt: e.attempt, problems: e.problems }] }
    default:
      return s
  }
}

export function Work({ loaded, sheet, onFinish }: { loaded: Loaded; sheet: Sheet; onFinish: (r: { out?: RunOutput; error?: { step: string; message: string; detail?: string }; seconds: number; dropped: string[] }) => void }) {
  const [s, dispatch] = useReducer(reduce, init)
  const [calc, setCalc] = useState<{ calc: CalcResult[]; table: ChangeLine[] } | null>(null)
  const [focus, setFocus] = useState<SourceRef[]>([])
  // 데이터를 놓은 자리 (카드 ID → 자리). 자리 목록은 place 질문이 준다
  const [placed, setPlaced] = useState<Record<string, string>>({})
  const [slots, setSlots] = useState<Extract<ChoiceRequest, { kind: 'place' }>['slots']>([])
  useEffect(() => {
    if (s.request?.kind === 'place') setSlots(s.request.slots)
  }, [s.request])
  const onPlace = useCallback((cardId: string, location: string | null) => setPlaced(({ [cardId]: _, ...rest }) => (location ? { ...rest, [cardId]: location } : rest)), [])
  const run = useRef<RunHandle | null>(null)

  useEffect(() => {
    // StrictMode에서 두 번 붙어도 섞이지 않게 실행마다 따로 둔다
    const queue: AgentEvent[] = []
    let saved: RunOutput | undefined
    const dropped: string[] = []
    const started = Date.now()
    let live = true
    const handle = bridge.startRun(loaded, {
      event: (e) => live && queue.push(e),
      calc: (c, table) => live && setCalc({ calc: c, table }),
      saved: (o) => (saved = o),
      dropped: (id, d) => dropped.push(...d.map((x) => `${id}: "${x.label}" — ${x.reason}`)),
    })
    run.current = handle
    // 이벤트를 조금씩 꺼내 커서가 움직이는 것이 보이게 한다. 실행기는 사용자 답을 기다리는 동안 멈춰 있다
    // 쪽을 채우는 fill 이벤트는 블록마다 잠깐 멈춰, 한 블록씩 채워지는 것이 보이게 한다
    let holdUntil = 0
    const timer = setInterval(() => {
      if (Date.now() < holdUntil) return
      const e = queue.shift()
      if (!e) return
      dispatch(e)
      if (e.type === 'fill') holdUntil = Date.now() + FILL_MS
      if (e.type === 'done' || e.type === 'error') {
        clearInterval(timer)
        const seconds = Math.round((Date.now() - started) / 1000)
        setTimeout(() => live && onFinish(e.type === 'done' ? { out: saved, seconds, dropped } : { error: { step: STEPS[e.step], ...e.error }, seconds, dropped }), 600)
      }
    }, 45)
    return () => {
      live = false
      clearInterval(timer)
      handle.stop()
    }
  }, [loaded, onFinish])

  const answer = useCallback(
    (a: Answer) => {
      const r = s.request
      if (!r) return
      if (r.kind === 'apply' && 'pick' in a && a.pick === 'yes') dispatch({ type: 'approved', lines: r.lines })
      dispatch(r.kind === 'data' && 'picks' in a ? { type: 'answered', decided: Object.fromEntries(r.cards.map((c) => [c.id, a.picks.includes(c.id)])) } : { type: 'answered' })
      run.current?.answer({ requestId: r.id, ...a })
    },
    [s.request],
  )

  // 에이전트가 보는 곳이 패널 밖이면 그 패널을 넘겨 따라간다
  useEffect(() => {
    if (s.last) document.querySelector(`[data-cursor="${CSS.escape(s.last)}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [s.last])

  // 보고서는 빈 양식에서 시작한다. 실행기가 쪽마다 채우는 fill 이벤트의 upTo 앞 블록과, 고른 줄이 들어간 블록만 보인다
  const blockOf = (loc: string) => Number(/^b(\d+)/.exec(loc)?.[1] ?? -1)

  // 커서 위치를 재는 효과가 그릴 때마다 돌지 않게 같은 객체를 쓴다
  const working = useMemo(() => Object.fromEntries(Object.entries(s.cursors).filter(([a]) => s.active.includes(a as AgentName))), [s.cursors, s.active])
  const pending = s.request?.kind === 'apply' ? s.request.lines : []
  const pendingAt = useMemo(() => new Set(pending.map((l) => l.location)), [s.request]) // eslint-disable-line react-hooks/exhaustive-deps
  // 채우는 블록을 따라 보고서를 굴린다
  useEffect(() => {
    const b = `report:b${s.upTo - 1}`
    if (s.upTo) (document.querySelector(`[data-cursor="${b}"]`) ?? document.querySelector(`[data-cursor^="${b}:"]`))?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [s.upTo])
  // 빈 칸을 묻거나 반영을 물을 때 보고서를 그 자리로 굴린다. 칸(b5:r1:c1)이 없으면 그 블록(b5)으로
  useEffect(() => {
    const r = s.request
    const loc = r?.kind === 'fill' || r?.kind === 'view' ? r.location : r?.kind === 'apply' ? r.lines[0]?.location : undefined
    if (!loc) return
    const el = document.querySelector(`[data-cursor="report:${CSS.escape(loc)}"]`) ?? document.querySelector(`[data-cursor="report:${/^b\d+/.exec(loc)?.[0]}"]`)
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [s.request])
  const placedAt: Record<string, string[]> = {}
  for (const [id, loc] of Object.entries(placed)) (placedAt[loc] ??= []).push(id)
  const placing = s.request?.kind === 'place'
  // 놓는 중에는 모든 자리를, 놓은 뒤에는 아직 채우지 않은 자리만 "들어갈 자리"로 보인다
  const drops = s.step !== 'choose' ? [] : slots
    .filter((d) => placing || (placedAt[d.location] && !s.approved.some((l) => l.location === d.location)))
    .map((d) => ({ ...d, open: placing, cards: (placedAt[d.location] ?? []).map((id) => ({ id, title: s.cards.find((c) => c.id === id)?.title ?? id })) }))
  const shown = mergeLines([...(calc?.table ?? []).filter((l) => blockOf(l.location) < s.upTo && !(l.location in placedAt)), ...s.approved, ...pending])
  const chosenAt = new Set([...s.approved, ...pending].map((l) => blockOf(l.location)))
  const checked = ORDER.indexOf(s.step) >= ORDER.indexOf('patch')
  const askedIds = !s.request ? [] : s.request.kind === 'data' ? s.request.cards.map((c) => c.id) : s.request.kind === 'view' ? s.request.cardIds : 'cardId' in s.request ? [s.request.cardId] : []
  const asked = askedIds[0]
  const askedAt = s.cards.findIndex((c) => c.id === asked)
  const settled = Object.keys(s.decided).length

  return (
    <Shell
      phase={1}
      right={(['editor', 'find', 'calc', 'review', 'edit'] as const).map((a) => (
        <span key={a} className="legend">
          <i className="dot" style={tint(AGENTS[a].color)} />
          {AGENTS[a].name}
        </span>
      ))}
    >
      <div className="work">
        <Pipeline step={s.step} />
        <div className="panels">
          <section className="panel">
            <div className="panel-head">
              <b>원본 수치</b>
              <span className="sub" title={loaded.notes.join(' · ')}>{loaded.numbersName} · {loaded.notes.join(' · ')}</span>
            </div>
            <div className="panel-body" data-panel="table">
              <SheetGrid sheet={sheet} input={loaded} visited={s.visited} focus={focus} />
            </div>
          </section>
          <section className="panel">
            <div className="panel-head">
              <b>보고서</b>
              <span className="sub">{loaded.reportName} · 지난 분기 → 이번 분기</span>
              {shown.length > 0 && <span className="tag" style={tint('var(--ok)')}>바뀜 {shown.length - pending.length}</span>}
              {pending.length > 0 && <span className="tag" style={tint('var(--preview)')}>미리보기 {pending.length}</span>}
            </div>
            <div className="panel-body" data-panel="report">
              <ReportDoc markdown={loaded.report} memo={loaded.memo} lines={shown} pending={pendingAt} checked={checked} calc={calc?.calc} focus={focus} onFocus={setFocus} blank={(bi) => bi >= s.upTo && !chosenAt.has(bi)} drops={drops} onDrop={(loc, id) => onPlace(id, loc)} onLift={(id) => placing && onPlace(id, null)} />
            </div>
          </section>
          <section className="panel">
            <div className="panel-head">
              <b>결정</b>
              <span className="sub">{s.cards.length ? `후보 ${s.cards.length}개 중 ${settled}개 결정` : '후보를 만드는 중'}</span>
            </div>
            <div className="panel-body side-body" data-panel="side">
              {s.request ? (
                <Question request={s.request} card={s.cards[askedAt]} index={askedAt} total={s.cards.length} onAnswer={answer} onFocus={setFocus} placed={placed} onPlace={onPlace} />
              ) : (
                <div className="status">
                  <i className="spinner" style={tint(AGENTS[STEP_AGENT[s.step]].color)} />
                  <span>
                    <b>{STEPS[s.step]}</b> · {DOING[s.step]}
                  </span>
                </div>
              )}
              {s.problems.map((p) => (
                <div key={p.attempt} className="alert">
                  <b>검수 {p.attempt}회째 통과 못 함</b>
                  {p.problems.map((x) => <div key={x}>{x}</div>)}
                </div>
              ))}
              {s.plan?.requests.map((r) => (
                <div key={r} className="alert">
                  <b>편집장 요청</b>
                  <div>{r}</div>
                </div>
              ))}
              <ol className="queue">
                {groups(s.cards, s.plan).map((g) => [
                  g.title && (
                    <li key={`story:${g.title}`} className="qstory" title={g.reason}>
                      <b>{g.title}</b>
                      <span>{g.reason}</span>
                    </li>
                  ),
                  ...g.cards.map(({ card: c, reason }) => {
                    const state = askedIds.includes(c.id) ? 'now' : c.id in s.decided ? (s.decided[c.id] ? 'in' : 'out') : g.skipped ? 'out' : 'wait'
                    return (
                      <li key={c.id} className="qrow" data-state={state} data-cursor={askedIds.includes(c.id) ? undefined : `side:${c.id}`}>
                        <i className="dot" style={tint(state === 'out' || state === 'wait' ? 'var(--line-2)' : AGENTS[c.agent].color)} />
                        <span className="t" title={reason ? `${c.title} — ${reason}` : c.title}>{c.title}</span>
                        {state === 'now' && <span className="tag" style={tint('var(--tx-1)')}>지금</span>}
                        {state === 'in' && <span className="tag" style={tint('var(--ok)')}>넣음</span>}
                        {state === 'out' && <span className="tag">{g.skipped ? '안 다룸' : '뺌'}</span>}
                      </li>
                    )
                  }),
                ])}
              </ol>
            </div>
          </section>
        </div>
        <Cursors cursors={working} />
      </div>
    </Shell>
  )
}

/** 대기열 묶음. 편집 계획이 있으면 이야기 순서대로, 다루지 않는 카드는 끝에 이유와 함께 둔다 */
function groups(cards: Card[], plan: EditPlan | null) {
  if (!plan) return [{ title: '', reason: '', skipped: false, cards: cards.map((card) => ({ card, reason: '' })) }]
  const byId = new Map(cards.map((c) => [c.id, c]))
  const pick = (ids: { id: string; reason: string }[]) => ids.flatMap(({ id, reason }) => (byId.has(id) ? [{ card: byId.get(id)!, reason }] : []))
  return [
    ...plan.stories.map((st) => ({ title: st.title, reason: st.reason, skipped: false, cards: pick(st.cardIds.map((id) => ({ id, reason: '' }))) })),
    ...(plan.skipped.length ? [{ title: `다루지 않은 것 ${plan.skipped.length}개`, reason: '편집장이 뺀 카드. 이유는 카드에 마우스를 올리면 보인다', skipped: true, cards: pick(plan.skipped.map((x) => ({ id: x.cardId, reason: x.reason }))) }] : []),
  ]
}

function Pipeline({ step }: { step: StepName }) {
  const now = ORDER.indexOf(step)
  return (
    <ol className="pipeline">
      {ORDER.map((st, i) => (
        <li key={st} className="pstep" data-state={i < now ? 'done' : i === now ? 'on' : 'todo'} style={tint(AGENTS[STEP_AGENT[st]].color)}>
          <span className="pstep-n">{String(i + 1).padStart(2, '0')}</span>
          {STEPS[st]}
          <i className="dot" />
        </li>
      ))}
    </ol>
  )
}

const FLOW: ChoiceRequest['kind'][] = ['data', 'view', 'wording', 'interpretation', 'cause', 'outlook', 'apply']
const FLOW_NAME: Record<ChoiceRequest['kind'], string> = { data: '데이터', view: '보여주기', wording: '문장', interpretation: '해석', cause: '원인', outlook: '전망', apply: '반영', fill: '빈 칸', place: '자리' }
/** 블록 하나를 채우고 다음 블록으로 가기까지 (ms) */
const FILL_MS = 260
const FILL = {
  cell: { ask: '수치 파일에 이 칸의 값이 없습니다. 값을 적어 주세요.', none: '모르면 비워 두세요.', write: '값 (숫자)' },
  text: { ask: '이 칸에 들어갈 이번 분기 설명을 골라 주세요.', none: '후보가 없습니다. 직접 적거나 비워 두세요.', write: '설명 직접 쓰기' },
  date: { ask: '이번 보고서의 발표일을 적어 주세요.', none: '모르면 비워 두세요.', write: '예: 2024. 11. 7' },
}
const KIND: Record<string, { q: string; skip?: string; write: string }> = {
  wording: { q: '문장을 넣는다면 어떻게 쓸까요?', skip: '문장 넣지 않기', write: '직접 쓰기' },
  interpretation: { q: '해석을 붙일까요?', skip: '붙이지 않기', write: '직접 쓰기' },
  cause: { q: '원인을 쓸까요?', skip: '비워 두기', write: '직접 쓰기' },
  outlook: { q: '전망·계획을 쓸까요?', skip: '비워 두기', write: '직접 쓰기' },
  fill: { q: '', skip: '비워 두기', write: '' },
}

/** 지금 묻는 것 하나. 숫자 키로 후보를 고르고, Enter는 넣기·반영, Esc는 빼기·비워 두기·다시 고르기다 */
function Question({ request: r, card, index, total, onAnswer, onFocus, placed, onPlace }: { request: ChoiceRequest; card?: Card; index: number; total: number; onAnswer: (a: Answer) => void; onFocus: (s: SourceRef[]) => void; placed: Record<string, string>; onPlace: (cardId: string, location: string | null) => void }) {
  const [text, setText] = useState('')
  useEffect(() => {
    setText('')
    document.querySelector('[data-panel="side"]')?.scrollTo({ top: 0 })
  }, [r.id])
  const yesNo = r.kind === 'apply'
  const blocked = r.kind === 'apply' && r.problems.length > 0
  const options: Option[] = r.kind === 'data' || r.kind === 'apply' || r.kind === 'place' ? [] : r.kind === 'fill' ? (r.options ?? []) : r.options
  const skip = KIND[r.kind]?.skip
  const sentence = r.kind !== 'data' && r.kind !== 'view' && r.kind !== 'apply' && r.kind !== 'place'

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return
      const el = e.target
      if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return
      if (r.kind === 'data') return // 데이터 고르기는 DataPick이 키를 받는다
      if (r.kind === 'place') return // 자리 놓기는 PlacePick이 받는다
      if (e.key === 'Enter' && yesNo && !blocked && !(el instanceof HTMLButtonElement)) onAnswer({ pick: 'yes' })
      else if (e.key === 'Escape' && yesNo) onAnswer({ pick: 'no' })
      else if (e.key === 'Escape' && skip) onAnswer({ skip: true })
      else if (/^[1-9]$/.test(e.key) && options[Number(e.key) - 1]) onAnswer({ pick: options[Number(e.key) - 1]!.id })
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [r.id, yesNo, blocked, skip, onAnswer]) // eslint-disable-line react-hooks/exhaustive-deps

  const at = FLOW.indexOf(r.kind)
  return (
    <div key={r.id}>
      {r.kind !== 'place' && r.kind !== 'fill' && !(r.kind === 'view' && r.location) && <ol className="flow" aria-label={`카드 ${index + 1} / ${total}`}>
        {FLOW.map((k, i) => (
          <li key={k} data-state={i < at ? 'done' : i === at ? 'on' : 'todo'}>{FLOW_NAME[k]}</li>
        ))}
      </ol>}
      {r.kind === 'data' && <DataPick request={r} onAnswer={onAnswer} onFocus={onFocus} />}
      {card && sentence && (
        <div className="card" data-cursor={`side:${card.id}`}>
          <div className="card-title">{card.title}</div>
          {card.evidence.map((e) => <div key={e} className="card-evidence">{e}</div>)}
          <div title="막대·점을 누르면 원본 셀을 표시합니다">
            <ChartView spec={card.chart} height={card.chart.kind === 'bar-line' ? 220 : 170} onPick={onFocus} palette={DARK} />
          </div>
        </div>
      )}
      {r.kind === 'place' && <PlacePick request={r} placed={placed} onPlace={onPlace} onAnswer={onAnswer} onFocus={onFocus} />}
      {r.kind !== 'data' && r.kind !== 'place' && <div className="q" data-cursor="side:question">
        {r.kind === 'view' && (
          <>
            {r.label ? (
              <>
                <div className="q-title">{r.label}</div>
                <p className="q-ask">이 데이터를 어떤 모양으로 넣을까요? 고르면 그 자리부터 채웁니다.</p>
              </>
            ) : (
              <div className="q-title">어떤 그래프나 표로 보일까요?</div>
            )}
            {options.map((o, i) => (
              <button key={o.id} className="opt" data-act="option" onClick={() => onAnswer({ pick: o.id })}>
                <span className="kbd">{i + 1}</span>
                <span className="opt-body">
                  {o.label}
                  <ViewPreview option={o} onFocus={onFocus} />
                </span>
              </button>
            ))}
          </>
        )}
        {r.kind === 'apply' && (
          <>
            <div className="q-title">이대로 반영할까요?</div>
            <div className="diff">
              <div className="opt-meta">보여주기: {r.view.label}</div>
              <ViewPreview option={r.view} onFocus={onFocus} />
            </div>
            {r.lines.every((l) => l.location.endsWith(VIEW_TAG)) && <p className="q-hint">문장은 넣지 않습니다.</p>}
            {r.lines.filter((l) => !l.location.endsWith(VIEW_TAG)).map((l) => (
              <div key={l.location} className="diff">
                <div className="diff-before">{l.before || '(새 문단)'}</div>
                <div className="diff-after">{l.after}</div>
              </div>
            ))}
            {blocked && (
              <div className="alert">
                <b>검수에 걸려 반영할 수 없습니다. 다시 골라 주세요</b>
                {r.problems.map((p) => <div key={p}>{p}</div>)}
              </div>
            )}
            <div className="q-buttons">
              <button className="btn primary" data-act="yes" disabled={blocked} onClick={() => onAnswer({ pick: 'yes' })}>반영 <span className="kbd">↵</span></button>
              <button className="btn" data-act="no" onClick={() => onAnswer({ pick: 'no' })}>다시 고르기 <span className="kbd">esc</span></button>
            </div>
          </>
        )}
        {sentence && (
          <>
            {r.kind === 'fill' ? (
              // 무엇을 채우는지(굵게) → 어떻게 할지 → 지난 보고서 그 자리 값
              <>
                <div className="q-title">{r.label.replace(/ · 글 칸$/, '')}</div>
                <p className="q-ask">{FILL[r.slot].ask}</p>
                <p className="q-hint">
                  지난 보고서: {r.before.trim()}
                  <br />
                  {options.length ? '후보는 이번 분기 메모에서 찾은 문장입니다. 고르거나, 직접 적거나, 비워 두세요.' : `${FILL[r.slot].none} AI가 지어내지 않습니다.`}
                </p>
              </>
            ) : (
              <div className="q-title">{KIND[r.kind]!.q}</div>
            )}
            {options.length === 0 && r.kind !== 'fill' && (
              <p className="q-hint">
                {r.kind === 'cause' || r.kind === 'outlook' ? '지난 보고서와 메모에서 찾은 후보가 없습니다. 직접 적거나 비워 두세요. AI가 원인을 지어내지 않습니다.' : '후보가 없습니다. 직접 적거나 비워 두세요.'}
              </p>
            )}
            {options.map((o, i) => (
              <OptionButton key={o.id} option={o} n={i + 1} computed={r.kind !== 'wording'} onPick={() => onAnswer({ pick: o.id })} onFocus={onFocus} />
            ))}
            <form
              className="write-row"
              onSubmit={(e) => {
                e.preventDefault()
                if (text.trim()) onAnswer({ write: text })
              }}
            >
              <input className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder={r.kind === 'fill' ? FILL[r.slot].write : KIND[r.kind]!.write} />
              <button className="btn" data-act="write" disabled={!text.trim()}>쓰기</button>
              {skip && <button type="button" className="btn link" data-act="skip" onClick={() => onAnswer({ skip: true })}>{skip} <span className="kbd">esc</span></button>}
            </form>
          </>
        )}
      </div>}
    </div>
  )
}

/** 한 줄 요약: 처음 값 → 마지막 값. 구성·분포처럼 시간 순서가 아닌 그래프는 값 개수만 */
function summary(card: Card): string {
  const s = card.chart.series[0]
  const first = s?.points[0]
  const last = s?.points.at(-1)
  if (!s || !first || !last) return ''
  const n = (v: number) => v.toLocaleString('ko-KR', { maximumFractionDigits: 1 })
  if (['pie', 'stacked-100', 'waterfall', 'box'].includes(card.chart.kind)) return `${s.points.length}개 값 · ${s.unit}`
  return `${first.label} ${n(first.value)} → ${last.label} ${n(last.value)} ${s.unit}`
}

/** 1. 쓸 데이터 고르기. 줄을 누르면 왼쪽 원본에서 그 숫자를 보여주고 그래프를 펼친다. 체크한 것으로 다음에 간다 */
/** 쓸 데이터를 체크하고, 체크한 데이터를 보고서의 점선 자리에 끌어다 놓는다. 한 자리에 여러 개를 놓을 수 있다 */
function PlacePick({ request: r, placed, onPlace, onAnswer, onFocus }: { request: Extract<ChoiceRequest, { kind: 'place' }>; placed: Record<string, string>; onPlace: (cardId: string, location: string | null) => void; onAnswer: (a: Answer) => void; onFocus: (s: SourceRef[]) => void }) {
  const [checked, setChecked] = useState<string[]>([])
  const toggle = (id: string) => {
    if (checked.includes(id)) onPlace(id, null)
    setChecked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  }
  const left = checked.filter((id) => !placed[id]).length
  const slotName = (loc: string) => r.slots.find((x) => x.location === loc)?.label ?? loc
  return (
    <div className="q" data-cursor="side:question">
      <div className="q-title">{checked.length ? '고른 데이터를 보고서의 점선 자리에 끌어다 놓으세요' : '이번 보고서에 쓸 데이터를 고르세요'}</div>
      <p className="q-hint">점선 칸은 지난 보고서 양식에서 데이터가 들어갈 자리입니다. 한 자리에 여러 개를 놓을 수 있습니다. 놓은 뒤 위에서부터 하나씩 그래프·표와 문장을 고릅니다.</p>
      {r.cards.map((c) => (
        <div
          key={c.id}
          className="pick"
          data-on={checked.includes(c.id) || undefined}
          data-cursor={`side:${c.id}`}
          draggable={checked.includes(c.id)}
          onDragStart={(e) => e.dataTransfer.setData('text/card', c.id)}
        >
          <label className="pick-check">
            <input type="checkbox" checked={checked.includes(c.id)} onChange={() => toggle(c.id)} />
          </label>
          <button className="pick-body" data-act="look" onClick={() => onFocus(c.chart.series.flatMap((x) => x.points.flatMap((p) => p.sources)))}>
            <span className="pick-title">{c.title}</span>
            <span className="pick-sum">{placed[c.id] ? `→ ${slotName(placed[c.id]!)}` : checked.includes(c.id) ? '보고서의 자리로 끌어다 놓으세요' : summary(c)}</span>
          </button>
        </div>
      ))}
      <div className="q-buttons">
        <button className="btn primary" data-act="yes" disabled={left > 0} onClick={() => onAnswer({ place: checked.map((id) => ({ cardId: id, location: placed[id]! })) })}>
          {!checked.length ? '데이터 없이 진행' : left ? `자리에 놓지 않은 데이터 ${left}개` : `${checked.length}개 넣고 위에서부터 고르기`}
        </button>
      </div>
    </div>
  )
}

function DataPick({ request: r, onAnswer, onFocus }: { request: Extract<ChoiceRequest, { kind: 'data' }>; onAnswer: (a: Answer) => void; onFocus: (s: SourceRef[]) => void }) {
  const [picked, setPicked] = useState<string[]>(r.cards.slice(0, 1).map((c) => c.id))
  const [open, setOpen] = useState<string | null>(null)
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const look = (c: Card) => {
    setOpen((o) => (o === c.id ? null : c.id))
    onFocus(c.chart.series.flatMap((s) => s.points.flatMap((p) => p.sources)))
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLInputElement) return
      if (e.key === 'Enter' && picked.length && !(e.target instanceof HTMLButtonElement)) onAnswer({ picks: picked })
      else if (e.key === 'Escape') onAnswer({ picks: [] })
      else if (/^[1-9]$/.test(e.key) && r.cards[Number(e.key) - 1]) toggle(r.cards[Number(e.key) - 1]!.id)
    }
    addEventListener('keydown', onKey)
    return () => removeEventListener('keydown', onKey)
  }, [r.id, picked, onAnswer]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <div className="card">
        <div className="card-title">{r.story.title}</div>
        {r.story.reason && <div className="card-evidence">{r.story.reason}</div>}
      </div>
      <div className="q" data-cursor="side:question">
        <div className="q-title">어떤 데이터를 쓸까요?</div>
        <p className="q-hint">줄을 누르면 왼쪽 원본에서 그 숫자를 보여줍니다.</p>
        {r.cards.map((c, i) => (
          <div key={c.id} className="pick" data-on={picked.includes(c.id) || undefined} data-cursor={`side:${c.id}`}>
            <label className="pick-check">
              <input type="checkbox" checked={picked.includes(c.id)} onChange={() => toggle(c.id)} />
              <span className="kbd">{i + 1}</span>
            </label>
            <button className="pick-body" data-act="look" onClick={() => look(c)}>
              <span className="pick-title">{c.title}</span>
              <span className="pick-sum">{summary(c)}</span>
            </button>
            {open === c.id && (
              <div className="pick-chart">
                <ChartView spec={c.chart} height={c.chart.kind === 'bar-line' ? 200 : 150} onPick={onFocus} palette={DARK} />
              </div>
            )}
          </div>
        ))}
        <div className="q-buttons">
          <button className="btn primary" data-act="yes" disabled={!picked.length} onClick={() => onAnswer({ picks: picked })}>
            {picked.length ? `${picked.length}개로 그래프 고르기` : '데이터를 골라 주세요'} <span className="kbd">↵</span>
          </button>
          <button className="btn" data-act="no" onClick={() => onAnswer({ picks: [] })}>이 이야기 빼기 <span className="kbd">esc</span></button>
        </div>
      </div>
    </>
  )
}

/** 보여주기 선택지의 미리보기: 그래프, 표, 또는 없음 */
function ViewPreview({ option: o, onFocus }: { option: Option; onFocus: (s: SourceRef[]) => void }) {
  if (o.chart) return <ChartView spec={o.chart} height={o.chart.kind === 'bar-line' ? 200 : 150} onPick={onFocus} palette={DARK} />
  if (!o.table) return null
  return (
    <table className="mini">
      <tbody>
        {o.table.map((row, i) => (
          <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>
        ))}
      </tbody>
    </table>
  )
}

function OptionButton({ option: o, n, computed, onPick, onFocus }: { option: Option; n: number; computed: boolean; onPick: () => void; onFocus: (s: SourceRef[]) => void }) {
  const quotes = (o.sources ?? []).filter((x) => x.file !== 'numbers')
  const tag = o.ai ? <span className="tag" style={tint('var(--warn)')}>AI 후보</span> : computed && o.id.includes('/') ? <span className="tag" style={tint('var(--blue)')}>코드 계산</span> : null
  return (
    <button className="opt" data-act="option" onClick={onPick} onMouseEnter={() => o.sources?.length && onFocus(o.sources)}>
      <span className="kbd">{n}</span>
      <span className="opt-body">
        {o.label}
        {(tag || quotes.length > 0) && (
          <span className="opt-meta">
            {tag}
            {quotes.map((q) => <span key={q.at}>출처: {q.file === 'memo' ? '메모' : '지난 보고서'} {q.at} “{q.text}”</span>)}
          </span>
        )}
        {o.chart && <ChartView spec={o.chart} height={150} onPick={onFocus} palette={DARK} />}
      </span>
    </button>
  )
}

function SheetGrid({ sheet, input, visited, focus }: { sheet: Sheet; input: Loaded; visited: Record<string, AgentName>; focus: SourceRef[] }) {
  const { rows, cols, byAddr, itemOfRow, head } = useMemo(() => {
    const byAddr = new Map(sheet.cells.map((c) => [c.address, c]))
    const rows = [...new Set(sheet.cells.map((c) => c.row))].sort((a, b) => a - b)
    const maxCol = Math.max(...sheet.cells.map((c) => c.col))
    const cols = Array.from({ length: maxCol }, (_, i) => String.fromCharCode(65 + i))
    const itemOfRow = new Map(input.input.items.map((s) => [Number(s.periods[0]!.sources[0]!.at.match(/(\d+)$/)![1]), s.item]))
    // 첫 항목 바로 위 행이 기간 머리다. 아래로 넘겨도 어느 기간인지 보이게 고정한다
    const head = Math.min(...itemOfRow.keys()) - 1
    return { rows, cols, byAddr, itemOfRow, head }
  }, [sheet, input])
  const on = new Set(focus.filter((f) => f.file === 'numbers').map((f) => f.at.split('!')[1]))
  useEffect(() => {
    // 가장 최근 기간(오른쪽 끝) 칸이 보이게 넘긴다. 이번 분기 값이 가장 중요하다
    const last = [...on].filter((x): x is string => !!x).sort((a, b) => a.length - b.length || a.localeCompare(b)).at(-1)
    if (last) document.getElementById(`cell-${last}`)?.scrollIntoView({ block: 'center', inline: 'nearest' })
  }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <table className="sheet">
      <tbody>
        {rows.map((r) => {
          const item = itemOfRow.get(r)
          const seen = item && visited[`table:${item}`]
          return (
            <tr key={r} className={r === head ? 'head' : undefined} data-cursor={item ? `table:${item}` : undefined} data-seen={seen || undefined} style={seen ? tint(AGENTS[seen].color) : undefined}>
              {cols.map((c, i) => {
                const text = byAddr.get(`${c}${r}`)?.text
                const cls = [i === 0 ? 'name' : '', on.has(`${c}${r}`) ? 'hit' : ''].filter(Boolean).join(' ')
                return (
                  // 항목 열은 가로로 넘겨도 보이게 고정한다
                  <td key={c} id={`cell-${c}${r}`} title={i === 0 ? text : undefined} className={cls || undefined}>
                    {i === 0 && <span className="rownum">{r}</span>}
                    {text}
                  </td>
                )
              })}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

/** 에이전트 커서. 대상 칸(data-cursor)으로 움직이고 이름표를 단다 */
function Cursors({ cursors }: { cursors: State['cursors'] }) {
  const [pos, setPos] = useState<Record<string, { x: number; y: number }>>({})
  const measure = useCallback(() => {
    const next: Record<string, { x: number; y: number }> = {}
    for (const [agent, key] of Object.entries(cursors)) {
      const el = (key && document.querySelector(`[data-cursor="${CSS.escape(key)}"]`)) || document.querySelector(`[data-panel="${key?.split(':')[0]}"]`)
      if (!el) continue
      const r = el.getBoundingClientRect()
      const panel = el.closest('[data-panel]')?.getBoundingClientRect()
      // 대상의 오른쪽 위 모서리에 둔다 (글자를 가리지 않게). 패널 밖으로 나가면 패널 끝에 붙인다
      const y = Math.min(Math.max(r.top - 6, panel?.top ?? 0), (panel?.bottom ?? innerHeight) - 24)
      const right = Math.min(r.right, panel?.right ?? innerWidth)
      next[agent] = { x: Math.max(right - 96 - Object.keys(next).length * 8, panel?.left ?? 0), y }
    }
    setPos(next)
  }, [cursors])
  useLayoutEffect(measure, [measure])
  useEffect(() => {
    addEventListener('scroll', measure, true)
    addEventListener('resize', measure)
    return () => {
      removeEventListener('scroll', measure, true)
      removeEventListener('resize', measure)
    }
  }, [measure])
  return (
    <>
      {Object.entries(pos).map(([agent, p]) => {
        const a = AGENTS[agent as AgentName | 'me']
        return (
          <div key={agent} className="cursor" style={{ ...tint(a.color), transform: `translate(${p.x}px, ${p.y}px)` }}>
            <svg width="14" height="16" viewBox="0 0 14 16">
              <path d="M1 1 L13 8 L7 9 L4 15 Z" fill={a.color} stroke="#0d0e10" strokeWidth="1.2" />
            </svg>
            <span>{a.name}</span>
          </div>
        )
      })}
    </>
  )
}
