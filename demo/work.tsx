// ② 작업 화면 (기획서 v0.2 4절). 왼쪽 원본 수치 표, 가운데 고치는 중인 보고서와 메모, 오른쪽 카드와 선택지.
// 실행기가 내는 이벤트로 에이전트 커서를 움직인다. 고르는 것은 사용자뿐이고, 고른 것만 보고서에 들어간다.
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import type { Sheet } from '../src/adapters/xlsx/read-cells'
import type { CalcResult } from '../src/core/calculate'
import { numberParagraphs } from '../src/core/find-sources'
import { blocks, isLineBlock, mergeLines } from '../src/core/report-lines'
import { ChartView } from '../src/renderer/charts/ChartView'
import type { AgentEvent, AgentName, StepName } from '../src/shared/agent-events'
import type { ChangeLine } from '../src/shared/changes'
import type { Card, ChoiceRequest, Option } from '../src/shared/choices'
import type { SourceRef } from '../src/shared/sources'
import { startRun, type Loaded, type RunHandle, type RunOutput } from './run'

export const AGENTS: Record<AgentName | 'me', { color: string; name: string }> = {
  find: { color: '#257de0', name: '수치 찾기' },
  calc: { color: '#00a37a', name: '계산' },
  review: { color: '#f47230', name: '검수' },
  edit: { color: '#6a4ce2', name: '문서 고치기' },
  me: { color: '#191919', name: '나' },
}
const STEPS: Record<StepName, string> = {
  read: '읽기', match: '항목 맞추기', calc: '계산', candidates: '후보 만들기', choose: '고르기',
  changes: '수정 목록', review: '검수', patch: '문서 고치기', verify: '결과 확인',
}
const ORDER = Object.keys(STEPS) as StepName[]
const ink2 = '#666'
const line = '#e7e7e7'

interface State {
  step: StepName
  cursors: Partial<Record<AgentName | 'me', string>> // 'panel:target'
  visited: Record<string, AgentName> // 'table:영업이익' → 마지막으로 본 에이전트
  cards: Card[]
  request: ChoiceRequest | null
  approved: ChangeLine[]
  problems: { attempt: number; problems: string[] }[]
}
const init: State = { step: 'read', cursors: {}, visited: {}, cards: [], request: null, approved: [], problems: [] }

function reduce(s: State, e: AgentEvent | { type: 'approved'; lines: ChangeLine[] } | { type: 'answered' }): State {
  switch (e.type) {
    case 'step':
      return { ...s, step: e.step }
    case 'cursor': {
      const key = `${e.where.panel}:${e.where.target ?? ''}`
      return { ...s, cursors: { ...s.cursors, [e.agent]: key }, visited: { ...s.visited, [key]: e.agent } }
    }
    case 'card':
      return { ...s, cards: [...s.cards, e.card] }
    case 'wait':
      return { ...s, request: e.request, cursors: { ...s.cursors, me: 'side:question' } }
    case 'answered':
      return { ...s, request: null }
    case 'approved':
      return { ...s, approved: [...s.approved.filter((l) => !e.lines.some((x) => x.location === l.location)), ...e.lines] }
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
  const run = useRef<RunHandle | null>(null)

  useEffect(() => {
    // StrictMode에서 두 번 붙어도 섞이지 않게 실행마다 따로 둔다
    const queue: AgentEvent[] = []
    let saved: RunOutput | undefined
    const dropped: string[] = []
    const started = Date.now()
    let live = true
    const handle = startRun(loaded, {
      event: (e) => live && queue.push(e),
      calc: (c, table) => live && setCalc({ calc: c, table }),
      saved: (o) => (saved = o),
      dropped: (id, d) => dropped.push(...d.map((x) => `${id}: "${x.label}" — ${x.reason}`)),
    })
    run.current = handle
    // 이벤트를 조금씩 꺼내 커서가 움직이는 것이 보이게 한다. 실행기는 사용자 답을 기다리는 동안 멈춰 있다
    const timer = setInterval(() => {
      const e = queue.shift()
      if (!e) return
      dispatch(e)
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
    (a: { pick: string } | { write: string } | { skip: true }) => {
      const r = s.request
      if (!r) return
      if (r.kind === 'apply' && 'pick' in a && a.pick === 'yes') dispatch({ type: 'approved', lines: r.lines })
      // 지난 줄 고치기는 미리 보여 준다. 검수에 걸리면 같은 줄을 다시 묻고, 새 답이 같은 위치를 덮는다
      if (r.kind === 'line' && !('pick' in a && a.pick === 'keep') && !('skip' in a))
        dispatch({ type: 'approved', lines: [{ location: r.location, before: r.before, after: 'write' in a ? a.write : '', basis: [], choiceIds: [r.id] }] })
      dispatch({ type: 'answered' })
      run.current?.answer({ requestId: r.id, ...a })
    },
    [s.request],
  )

  const after = (step: StepName) => ORDER.indexOf(s.step) >= ORDER.indexOf(step)
  const pending = s.request?.kind === 'apply' ? s.request.lines : []
  const shown = mergeLines([...(calc?.table ?? []), ...s.approved, ...pending])
  const checked = after('patch')
  const askedCard = s.request && ('card' in s.request ? s.request.card.id : 'cardId' in s.request ? s.request.cardId : undefined)

  return (
    <div style={{ display: 'grid', gridTemplateRows: 'auto 1fr', height: '100vh' }}>
      <TopBar step={s.step} />
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 0.95fr) minmax(0, 1fr) minmax(0, 1.05fr)', minHeight: 0 }}>
        <section data-panel="table" style={{ overflow: 'auto', borderRight: `1px solid ${line}`, background: '#fafafa' }}>
          <PanelHead title="이번 분기 수치" sub={`${loaded.numbersName} · ${loaded.notes.join(' · ')}`} />
          <SheetGrid sheet={sheet} input={loaded} visited={s.visited} focus={focus} />
        </section>
        <section data-panel="report" style={{ overflow: 'auto', borderRight: `1px solid ${line}` }}>
          <PanelHead title="지난 분기 보고서 → 이번 분기" sub={`${loaded.reportName} · 바뀐 곳 ${shown.length}개${pending.length ? ` (반영 전 ${pending.length}개 미리보기)` : ''}`} />
          <ReportView markdown={loaded.report} memo={loaded.memo} lines={shown} pending={new Set(pending.map((l) => l.location))} checked={checked} calc={calc?.calc ?? []} focus={focus} onFocus={setFocus} />
        </section>
        <section data-panel="side" style={{ overflow: 'auto', background: '#fafafa' }}>
          {s.request && <Question request={s.request} cards={s.cards} onAnswer={answer} onFocus={setFocus} />}
          {!s.request && <Status s={s} />}
          {s.problems.map((p) => (
            <div key={p.attempt} style={{ margin: 12, padding: 10, borderRadius: 6, background: '#fff4e8', border: '1px solid #f4b183', fontSize: 12 }}>
              <b style={{ color: AGENTS.review.color }}>검수 {p.attempt}회째 통과 못 함</b>
              {p.problems.map((x) => <div key={x}>{x}</div>)}
            </div>
          ))}
          <div style={{ padding: '4px 12px 12px' }}>
            {s.cards.length > 0 && <div style={{ fontSize: 12, color: ink2, margin: '4px 0 8px' }}>후보 카드 {s.cards.length}개 · 위에서부터 하나씩 묻습니다</div>}
            {s.cards.map((c, i) => c.id !== askedCard && (
              <CardView key={c.id} card={c} onPick={setFocus} done={askedCard ? i < s.cards.findIndex((x) => x.id === askedCard) : false} />
            ))}
          </div>
        </section>
      </div>
      <Cursors cursors={s.cursors} />
    </div>
  )
}

function TopBar({ step }: { step: StepName }) {
  return (
    <header style={{ display: 'flex', alignItems: 'center', gap: 16, padding: '8px 16px', borderBottom: `1px solid ${line}`, fontSize: 13 }}>
      <b>deltadoc</b>
      <span style={{ color: ink2 }}>
        {ORDER.map((st, i) => (
          <span key={st} style={{ fontWeight: st === step ? 700 : 400, color: st === step ? '#191919' : ORDER.indexOf(step) > i ? ink2 : '#bbb' }}>
            {i > 0 && ' › '}
            {STEPS[st]}
          </span>
        ))}
      </span>
      <span style={{ marginLeft: 'auto', display: 'flex', gap: 12 }}>
        {Object.values(AGENTS).map((a) => (
          <span key={a.name} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <i style={{ width: 9, height: 9, borderRadius: 9, background: a.color, display: 'inline-block' }} />
            {a.name}
          </span>
        ))}
      </span>
    </header>
  )
}

const PanelHead = ({ title, sub }: { title: string; sub: string }) => (
  <div style={{ position: 'sticky', top: 0, zIndex: 1, background: 'inherit', padding: '10px 14px', borderBottom: `1px solid ${line}` }}>
    <b style={{ fontSize: 14 }}>{title}</b>
    <div style={{ fontSize: 11, color: ink2, marginTop: 2 }}>{sub}</div>
  </div>
)

function Status({ s }: { s: State }) {
  const text: Partial<Record<StepName, string>> = {
    read: '수치 파일과 지난 보고서를 읽고 있습니다',
    match: '수치 파일의 항목과 보고서의 항목을 맞추고 있습니다',
    calc: '증감, 증감률, 이익률을 계산하고 있습니다',
    candidates: '패턴 규칙을 돌려 후보 카드를 만들고 있습니다',
    changes: '표의 숫자와 고른 문장으로 수정 목록을 만들고 있습니다',
    review: '보고서의 숫자를 계산 결과와 대조하고 있습니다',
    patch: '보고서 사본에 반영하고 있습니다',
    verify: '저장한 결과를 다시 읽어 대조하고 있습니다',
  }
  return <div style={{ margin: 12, padding: 12, borderRadius: 8, background: '#fff', boxShadow: `0 0 0 1px ${line}`, fontSize: 13, color: ink2 }}>{text[s.step] ?? '…'}</div>
}

const KIND: Record<string, { q: string; skip?: string; write: string }> = {
  wording: { q: '어떻게 쓸까요?', write: 'C. 직접 쓰기' },
  interpretation: { q: '해석을 붙일까요?', skip: '붙이지 않기', write: '직접 쓰기' },
  cause: { q: '원인을 쓸까요?', skip: '비워 두기', write: '직접 쓰기' },
  outlook: { q: '전망·계획을 쓸까요?', skip: '비워 두기', write: '직접 쓰기' },
}

function Question({ request: r, cards, onAnswer, onFocus }: { request: ChoiceRequest; cards: Card[]; onAnswer: (a: { pick: string } | { write: string } | { skip: true }) => void; onFocus: (s: SourceRef[]) => void }) {
  const [text, setText] = useState('')
  useEffect(() => setText(r.kind === 'line' ? r.draft : ''), [r.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const card = cards.find((c) => c.id === ('card' in r ? r.card.id : 'cardId' in r ? r.cardId : undefined))
  const box = { margin: 12, padding: 12, borderRadius: 8, background: '#fff', boxShadow: `0 0 0 2px ${AGENTS.me.color}` }
  const btn = (primary = false) => ({ whiteSpace: 'nowrap' as const, padding: '6px 14px', borderRadius: 6, border: `1px solid ${primary ? '#191919' : '#ccc'}`, background: primary ? '#191919' : '#fff', color: primary ? '#fff' : '#191919', cursor: 'pointer' })
  return (
    <div data-cursor="side:question" style={box}>
      {card && <CardView card={card} onPick={onFocus} />}
      {r.kind === 'include' && (
        <>
          <b>이 패턴을 보고서에 넣을까요?</b>
          <div style={{ fontSize: 12, color: ink2, margin: '4px 0 8px' }}>그래프의 막대·점을 누르면 왼쪽 원본 셀이 강조됩니다.</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={btn(true)} onClick={() => onAnswer({ pick: 'yes' })}>넣기</button>
            <button style={btn()} onClick={() => onAnswer({ pick: 'no' })}>빼기</button>
          </div>
        </>
      )}
      {r.kind === 'apply' && (
        <>
          <b>이대로 반영할까요?</b>
          {r.lines.map((l) => (
            <div key={l.location} style={{ fontSize: 13, margin: '8px 0', lineHeight: 1.5 }}>
              <div style={{ color: ink2, textDecoration: 'line-through' }}>{l.before || '(새 문단)'}</div>
              <div style={{ background: '#efeafd', borderRadius: 4, padding: '2px 4px' }}>{l.after}</div>
            </div>
          ))}
          {r.problems.length > 0 && (
            <div style={{ margin: '8px 0', padding: 8, borderRadius: 6, background: '#fff4e8', border: '1px solid #f4b183', fontSize: 12 }}>
              <b style={{ color: AGENTS.review.color }}>검수에 걸려 반영할 수 없습니다. 다시 골라 주세요</b>
              {r.problems.map((p) => <div key={p}>{p}</div>)}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <button style={{ ...btn(true), opacity: r.problems.length ? 0.35 : 1 }} disabled={r.problems.length > 0} onClick={() => onAnswer({ pick: 'yes' })}>반영</button>
            <button style={btn()} onClick={() => onAnswer({ pick: 'no' })}>다시 고르기</button>
          </div>
        </>
      )}
      {r.kind === 'line' && (
        <>
          <b>지난 분기 글을 어떻게 할까요?</b>
          <div style={{ fontSize: 12, color: ink2, margin: '4px 0' }}>지난 분기의 설명이라 코드가 고치지 않습니다. 입력칸에는 항목 바로 뒤 증감률만 이번 분기로 바꾼 초안이 들어 있습니다.</div>
          <div style={{ fontSize: 13, lineHeight: 1.5, padding: '6px 8px', background: '#fafafa', borderRadius: 6 }}>{r.before}</div>
          {[...r.stale, ...r.problems].length > 0 && (
            <div style={{ margin: '8px 0', padding: 8, borderRadius: 6, background: '#fff4e8', border: '1px solid #f4b183', fontSize: 12 }}>
              {r.stale.length > 0 && <b style={{ color: AGENTS.review.color }}>지난 값이 남아 있어 그대로 둘 수 없습니다</b>}
              {r.stale.map((p) => <div key={p}>{p}</div>)}
              {r.problems.length > 0 && <b style={{ color: AGENTS.review.color }}>고쳐 쓴 글이 검수에 걸렸습니다. 다시 써 주세요</b>}
              {r.problems.map((p) => <div key={p}>{p}</div>)}
            </div>
          )}
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} style={{ width: '100%', boxSizing: 'border-box', marginTop: 8, padding: '6px 8px', border: '1px solid #ccc', borderRadius: 6, font: 'inherit', fontSize: 13 }} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
            <button style={btn(true)} disabled={!text.trim()} onClick={() => onAnswer({ write: text })}>고쳐 쓰기</button>
            {r.options.map((o) => <button key={o.id} style={btn()} onClick={() => onAnswer({ pick: o.id })}>{o.label}</button>)}
          </div>
        </>
      )}
      {r.kind !== 'include' && r.kind !== 'apply' && r.kind !== 'line' && (
        <>
          <b>{KIND[r.kind]!.q}</b>
          {r.options.length === 0 && (
            <div style={{ fontSize: 12, color: ink2, margin: '4px 0' }}>
              {r.kind === 'cause' || r.kind === 'outlook' ? '지난 보고서와 메모에서 찾은 후보가 없습니다. 직접 적거나 비워 두세요. AI가 원인을 지어내지 않습니다.' : '후보가 없습니다. 직접 적거나 비워 두세요.'}
            </div>
          )}
          {r.options.map((o, i) => (
            <OptionButton key={o.id} option={o} letter={r.kind === 'wording' ? String.fromCharCode(65 + i) : undefined} onPick={() => onAnswer({ pick: o.id })} onFocus={onFocus} />
          ))}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder={KIND[r.kind]!.write} style={{ flex: 1, minWidth: 140, padding: '6px 8px', border: '1px solid #ccc', borderRadius: 6 }} />
            <button style={btn()} disabled={!text.trim()} onClick={() => onAnswer({ write: text })}>쓰기</button>
            {KIND[r.kind]!.skip && <button style={btn()} onClick={() => onAnswer({ skip: true })}>{KIND[r.kind]!.skip}</button>}
          </div>
        </>
      )}
    </div>
  )
}

function OptionButton({ option: o, letter, onPick, onFocus }: { option: Option; letter?: string; onPick: () => void; onFocus: (s: SourceRef[]) => void }) {
  const quotes = (o.sources ?? []).filter((x) => x.file !== 'numbers')
  return (
    <button
      onClick={onPick}
      onMouseEnter={() => o.sources?.length && onFocus(o.sources)}
      style={{ all: 'unset', display: 'block', cursor: 'pointer', margin: '6px 0', padding: '8px 10px', borderRadius: 6, border: `1px solid ${line}`, fontSize: 13, lineHeight: 1.5, width: '100%', boxSizing: 'border-box' }}
    >
      {letter && <b style={{ marginRight: 6 }}>{letter}.</b>}
      {o.label}
      <div style={{ fontSize: 11, color: ink2, marginTop: 2 }}>
        {o.ai ? <span style={{ color: '#9a5b00', marginRight: 6 }}>AI 후보 · 저장해 둔 예시 응답</span> : o.id.includes('/') && !letter ? <span style={{ marginRight: 6 }}>코드 계산</span> : null}
        {quotes.map((q) => <span key={q.at}>출처: {q.file === 'memo' ? '메모' : '지난 보고서'} {q.at} “{q.text}”</span>)}
        {o.chart && <ChartView spec={o.chart} height={150} onPick={onFocus} />}
      </div>
    </button>
  )
}

function CardView({ card, onPick, done }: { card: Card; onPick: (s: SourceRef[]) => void; done?: boolean }) {
  return (
    <article data-cursor={`side:${card.id}`} style={{ background: '#fff', borderRadius: 8, padding: '10px 12px 2px', marginBottom: 8, boxShadow: `0 0 0 1px ${line}`, borderLeft: `4px solid ${AGENTS[card.agent].color}`, opacity: done ? 0.55 : 1 }}>
      <b style={{ fontSize: 14 }}>{card.title}</b>
      {card.evidence.map((e) => <div key={e} style={{ fontSize: 11, color: ink2, fontVariantNumeric: 'tabular-nums' }}>{e}</div>)}
      <ChartView spec={card.chart} height={card.chart.kind === 'bar-line' ? 220 : 170} onPick={onPick} />
    </article>
  )
}

function SheetGrid({ sheet, input, visited, focus }: { sheet: Sheet; input: Loaded; visited: Record<string, AgentName>; focus: SourceRef[] }) {
  const { rows, cols, byAddr, itemOfRow } = useMemo(() => {
    const byAddr = new Map(sheet.cells.map((c) => [c.address, c]))
    const rows = [...new Set(sheet.cells.map((c) => c.row))].sort((a, b) => a - b)
    const maxCol = Math.max(...sheet.cells.map((c) => c.col))
    const cols = Array.from({ length: maxCol }, (_, i) => String.fromCharCode(65 + i))
    const itemOfRow = new Map(input.input.items.map((s) => [Number(s.periods[0]!.sources[0]!.at.match(/(\d+)$/)![1]), s.item]))
    return { rows, cols, byAddr, itemOfRow }
  }, [sheet, input])
  const on = new Set(focus.filter((f) => f.file === 'numbers').map((f) => f.at.split('!')[1]))
  useEffect(() => {
    const first = [...on][0]
    if (first) document.getElementById(`cell-${first}`)?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' })
  }, [focus]) // eslint-disable-line react-hooks/exhaustive-deps
  const td = { padding: '3px 8px', borderBottom: `1px solid ${line}`, whiteSpace: 'nowrap' as const, fontSize: 12 }
  return (
    <table style={{ borderCollapse: 'collapse', fontVariantNumeric: 'tabular-nums', background: '#fff', margin: 10 }}>
      <tbody>
        {rows.map((r) => {
          const item = itemOfRow.get(r)
          const seen = item && visited[`table:${item}`]
          return (
            <tr key={r} data-cursor={item ? `table:${item}` : undefined} style={{ background: seen ? `${AGENTS[seen].color}14` : undefined }}>
              {cols.map((c, i) => {
                const hit = on.has(`${c}${r}`)
                const text = byAddr.get(`${c}${r}`)?.text
                // 항목 열은 가로로 넘겨도 보이게 고정한다
                const head = i === 0 ? { position: 'sticky' as const, left: 0, background: '#fff', maxWidth: 170, overflow: 'hidden', textOverflow: 'ellipsis', boxShadow: `1px 0 0 ${line}` } : { textAlign: 'right' as const }
                return (
                  <td key={c} id={`cell-${c}${r}`} title={i === 0 ? text : undefined} style={{ ...td, ...head, ...(hit ? { background: '#fff3b0', outline: '2px solid #f2a600', fontWeight: 700 } : {}) }}>
                    {i === 0 && <span style={{ color: '#aaa', marginRight: 8 }}>{r}</span>}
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

/** 보고서에 지금까지의 수정 줄을 얹어 보여준다. 바뀐 곳 초록, 반영 전 미리보기 보라, 검수를 통과하면 ✓ */
function ReportView({ markdown, memo, lines, pending, checked, calc, focus, onFocus }: { markdown: string; memo: string; lines: ChangeLine[]; pending: Set<string>; checked: boolean; calc: CalcResult[]; focus: SourceRef[]; onFocus: (s: SourceRef[]) => void }) {
  const at = new Map(lines.map((l) => [l.location, l]))
  const byId = new Map(calc.map((c) => [c.id, c]))
  const focused = new Set(focus.filter((f) => f.file !== 'numbers').map((f) => `${f.file}:${f.at}`))
  const sourcesOf = (l: ChangeLine) => l.basis.flatMap((id) => byId.get(id)?.sources ?? [])
  const style = (loc: string) => {
    const l = at.get(loc)
    if (!l) return {}
    return { background: pending.has(loc) ? '#efeafd' : '#e3f6ea', cursor: 'pointer' }
  }
  const mark = (loc: string) => (checked && at.has(loc) ? <span style={{ color: AGENTS.review.color, marginLeft: 4, fontWeight: 700 }}>✓</span> : null)
  const cells = (row: string) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
  return (
    <div style={{ padding: '8px 18px 24px', fontSize: 14, lineHeight: 1.7 }}>
      {blocks(markdown).map((b, bi) => {
        const loc = `b${bi}`
        const ins = lines.filter((l) => l.location.startsWith(`${loc}+`)) // 이 블록 뒤에 넣는 새 문단 (항목마다 하나)
        const para = `lastReport:p${bi + 1}`
        const hit = focused.has(para) ? { outline: '2px solid #f2a600', background: '#fff3b0' } : {}
        return (
          <div key={bi}>
            {b.startsWith('|') ? (
              <table style={{ borderCollapse: 'collapse', margin: '6px 0', fontVariantNumeric: 'tabular-nums' }}>
                <tbody>
                  {b.split('\n').map((row, ri) => /^\|[\s:|-]+\|$/.test(row.trim()) ? null : (
                    <tr key={ri}>
                      {cells(row).map((cell, ci) => {
                        const l = `${loc}:r${ri}:c${ci}`
                        return (
                          <td key={ci} data-cursor={`report:${l}`} title={at.get(l) ? `지난: ${cell}` : undefined} onClick={() => at.has(l) && onFocus(sourcesOf(at.get(l)!))} style={{ border: `1px solid ${line}`, padding: '2px 10px', whiteSpace: 'nowrap', textAlign: ci === 0 ? 'left' : 'right', fontWeight: ri === 0 ? 600 : 400, ...style(l) }}>
                            {at.get(l)?.after ?? cell}
                            {mark(l)}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : isLineBlock(b) && !at.has(loc) ? (
              <ul style={{ margin: '6px 0', paddingLeft: 4, listStyle: 'none' }}>
                {b.split('\n').map((row, k) => {
                  const l = `${loc}:l${k}`
                  const after = at.get(l)?.after
                  return (
                    <li key={k} data-cursor={`report:${l}`} title={at.get(l) ? `지난: ${row}` : undefined} onClick={() => at.has(l) && onFocus(sourcesOf(at.get(l)!))} style={{ borderRadius: 4, ...style(l), ...(after === '' ? { textDecoration: 'line-through', color: '#aaa' } : {}) }}>
                      {after || row}
                      {mark(l)}
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p data-cursor={`report:${loc}`} title={at.get(loc) ? `지난: ${b}` : undefined} onClick={() => at.has(loc) && onFocus(sourcesOf(at.get(loc)!))} style={{ margin: '6px 0', borderRadius: 4, fontWeight: b.startsWith('#') ? 700 : 400, fontSize: b.startsWith('# ') ? 18 : undefined, ...style(loc), ...hit }}>
                {(at.get(loc)?.after ?? b).replace(/^#+\s*/, '')}
                {mark(loc)}
              </p>
            )}
            {ins.map((l) => (
              <p key={l.location} data-cursor={`report:${l.location}`} style={{ margin: '6px 0', borderRadius: 4, ...style(l.location) }}>
                {l.after}
                {mark(l.location)}
              </p>
            ))}
          </div>
        )
      })}
      {memo.trim() && (
        <div style={{ marginTop: 18, padding: 10, borderRadius: 6, background: '#fafafa', border: `1px dashed #ccc`, fontSize: 13 }}>
          <div style={{ fontSize: 11, color: ink2 }}>메모 (이번 분기에 있었던 일)</div>
          {numberParagraphs(memo, 'memo').map((p) => (
            <div key={p.at} style={{ borderRadius: 4, ...(focused.has(`memo:${p.at}`) ? { outline: '2px solid #f2a600', background: '#fff3b0' } : {}) }}>
              <span style={{ color: '#aaa', marginRight: 6 }}>{p.at}</span>
              {p.text}
            </div>
          ))}
        </div>
      )}
    </div>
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
          <div key={agent} style={{ position: 'fixed', left: 0, top: 0, transform: `translate(${p.x}px, ${p.y}px)`, transition: 'transform 260ms ease', pointerEvents: 'none', zIndex: 10 }}>
            <svg width="14" height="16" viewBox="0 0 14 16" style={{ display: 'block' }}>
              <path d="M1 1 L13 8 L7 9 L4 15 Z" fill={a.color} stroke="#fff" strokeWidth="1.2" />
            </svg>
            <span style={{ position: 'absolute', left: 12, top: 12, background: a.color, color: '#fff', fontSize: 11, padding: '1px 6px', borderRadius: 4, whiteSpace: 'nowrap' }}>{a.name}</span>
          </div>
        )
      })}
    </>
  )
}
