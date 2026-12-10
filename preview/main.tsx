// 카드 그래프 미리보기. 왼쪽은 원본 시트, 오른쪽은 패턴 카드와 해석 후보. 지난 보고서가 있으면 가운데에 보고서 미리보기.
// 그래프를 누르면 그 값의 원본 셀이 왼쪽에서 강조된다 (기획서 D23). 카드의 A·B를 누르면 보고서에 그 문장이 들어간다.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import type { Cell, Sheet } from '../src/adapters/xlsx/read-cells'
import type { CalcResult } from '../src/core/calculate'
import { blocks, mergeLines, staleValues } from '../src/core/report-lines'
import type { ChangeLine } from '../src/shared/changes'
import { ChartView } from '../src/renderer/charts/ChartView'
import { COLORS } from '../src/renderer/charts/to-echarts'
import type { ChartSpec } from '../src/shared/charts'
import type { Option } from '../src/shared/choices'
import type { SourceRef } from '../src/shared/sources'

interface Preview {
  file: string
  sheet: Sheet
  cards: { id: string; title: string; evidence: string[]; chart: ChartSpec }[]
  options: Record<string, Option[]>
  words: Record<string, Option[]>
  report?: Report
}

interface Report {
  name: string
  markdown: string
  table: ChangeLine[]
  paragraphs: Record<string, ChangeLine>
  calc: CalcResult[]
  last: string
  periods: string[]
}

function App() {
  const [data, setData] = useState<Preview | null>(null)
  const [error, setError] = useState('')
  const [picked, setPicked] = useState<{ card: string; sources: SourceRef[] } | null>(null)
  const [chosen, setChosen] = useState<Record<string, string>>({}) // 카드 ID → 고른 표현(A·B) ID
  useEffect(() => {
    fetch('/cards.json')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('data/.preview/cards.json 이 없습니다. npm run preview:data 를 먼저 실행하세요.'))))
      .then(setData, (e: Error) => setError(e.message))
  }, [])
  if (error) return <p style={{ padding: 24 }}>{error}</p>
  if (!data) return null

  const highlighted = new Set(picked?.sources.map((s) => s.at.split('!')[1]))
  return (
    <div style={{ display: 'grid', gridTemplateColumns: data.report ? 'minmax(0, 0.9fr) minmax(0, 1fr) minmax(0, 1fr)' : 'minmax(0, 1.1fr) minmax(0, 1fr)', height: '100vh', fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif', color: COLORS.ink }}>
      <section style={{ overflow: 'auto', borderRight: `1px solid ${COLORS.grid}`, background: '#f9f9f9' }}>
        <header style={{ padding: '12px 16px', position: 'sticky', top: 0, background: '#f9f9f9', borderBottom: `1px solid ${COLORS.grid}` }}>
          <div style={{ fontSize: 12, color: COLORS.ink2 }}>원본</div>
          <strong>{data.file}</strong> <span style={{ color: COLORS.ink2 }}>· {data.sheet.name}</span>
          <div style={{ fontSize: 12, color: COLORS.ink2, marginTop: 4 }}>
            {picked ? `강조: ${picked.sources.map((s) => `${s.at} = ${s.text}`).join(', ')}` : '오른쪽 그래프의 막대·점·조각을 누르면 원본 셀이 강조됩니다'}
          </div>
        </header>
        <SheetGrid sheet={data.sheet} highlighted={highlighted} />
      </section>
      {data.report && <ReportView report={data.report} chosen={chosen} onPick={(sources) => setPicked({ card: '', sources })} />}
      <section style={{ overflow: 'auto', padding: 16, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12, alignContent: 'start' }}>
        {data.cards.map((c) => (
          <Card key={c.id} id={c.id} title={c.title} evidence={c.evidence} chart={c.chart} options={data.options[c.id] ?? []} words={data.words[c.id] ?? []} active={picked?.card === c.id} onPick={setPicked} chosen={chosen[c.id]} onChoose={data.report ? (w) => setChosen(({ [c.id]: was, ...rest }) => (was === w ? rest : { ...rest, [c.id]: w })) : undefined} />
        ))}
      </section>
    </div>
  )
}

function Card({ id, title, evidence, chart, options, words, active, onPick, chosen, onChoose }: { id: string; title: string; evidence: string[]; chart: ChartSpec; options: Option[]; words: Option[]; active: boolean; onPick: (p: { card: string; sources: SourceRef[] }) => void; chosen?: string; onChoose?: (wordingId: string) => void }) {
  const pick = useCallback((sources: SourceRef[]) => onPick({ card: id, sources }), [id, onPick])
  return (
    <article style={{ background: '#fff', borderRadius: 8, padding: '12px 12px 4px', boxShadow: `0 0 0 1px ${active ? '#257de0' : 'rgba(11,11,11,0.10)'}` }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <strong style={{ fontSize: 14 }}>{title}</strong>
        <span style={{ fontSize: 11, color: COLORS.ink2, whiteSpace: 'nowrap' }}>{chart.kind}</span>
      </div>
      {evidence.map((e) => (
        <div key={e} style={{ fontSize: 11, color: COLORS.ink2, marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>{e}</div>
      ))}
      <ChartView spec={chart} height={chart.kind === 'bar-line' ? 260 : chart.kind === 'stacked-100' ? 120 : 200} onPick={pick} />
      {words.length > 0 && (
        <div style={{ borderTop: `1px solid ${COLORS.grid}`, padding: '8px 0', fontSize: 13, lineHeight: 1.6 }}>
          <div style={{ fontSize: 11, color: COLORS.ink2 }}>어떻게 쓸까 (코드 템플릿){onChoose ? ' · 누르면 보고서에 들어갑니다' : ''}</div>
          {words.map((w) => (
            <button key={w.id} onClick={() => onChoose?.(w.id)} disabled={!onChoose} style={{ all: 'unset', display: 'block', cursor: onChoose ? 'pointer' : 'default', borderRadius: 4, padding: '0 4px', background: chosen === w.id ? '#e3f6ea' : undefined, outline: chosen === w.id ? '1px solid #2a9d5c' : undefined }}>
              <span style={{ color: COLORS.ink2, marginRight: 6 }}>{w.id.endsWith('/A') ? 'A' : 'B'}</span>
              {w.label}
            </button>
          ))}
        </div>
      )}
      {options.length > 0 && (
        <div style={{ borderTop: `1px solid ${COLORS.grid}`, padding: '8px 0' }}>
          <div style={{ fontSize: 11, color: COLORS.ink2 }}>해석 후보 (코드 계산) · 문장을 누르면 근거 셀 전체가 강조됩니다</div>
          {options.map((o) => (
            <div key={o.id} style={{ marginTop: 8 }}>
              <button
                onClick={() => pick(o.sources ?? [])}
                style={{ all: 'unset', cursor: 'pointer', fontSize: 13, lineHeight: 1.5, display: 'block' }}
              >
                {o.label}
              </button>
              {o.chart && <ChartView spec={o.chart} height={170} onPick={pick} />}
            </div>
          ))}
        </div>
      )}
    </article>
  )
}

/** 지난 보고서에 수정 줄을 반영해 보여준다. 바뀐 칸은 초록, 지난 값이 남은 칸은 주황. 바뀐 칸을 누르면 근거 셀이 강조된다 */
function ReportView({ report, chosen, onPick }: { report: Report; chosen: Record<string, string>; onPick: (sources: SourceRef[]) => void }) {
  const lines = mergeLines([...report.table, ...Object.values(chosen).map((id) => report.paragraphs[id]!)])
  const at = new Map(lines.map((l) => [l.location, l]))
  const stale = staleValues(report.markdown, lines, report.calc, report.last, report.periods)
  const staleAt = new Set(stale.map((p) => p.slice(0, p.indexOf(': 지난 값'))))
  const calcById = new Map(report.calc.map((c) => [c.id, c]))
  const sourcesOf = (l: ChangeLine) => l.basis.flatMap((id) => calcById.get(id)?.sources ?? [])
  const mark = (loc: string) => (at.has(loc) ? { background: '#e3f6ea', cursor: 'pointer' } : staleAt.has(loc) ? { background: '#ffe7c2' } : {})
  const click = (loc: string) => () => at.has(loc) && onPick(sourcesOf(at.get(loc)!))
  const cellsOf = (row: string) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
  return (
    <section style={{ overflow: 'auto', borderRight: `1px solid ${COLORS.grid}`, padding: '12px 20px', fontSize: 14, lineHeight: 1.7 }}>
      <div style={{ fontSize: 12, color: COLORS.ink2 }}>보고서 미리보기 · {report.name} · 바뀐 곳 {lines.length}개 (초록, 누르면 근거 셀 강조){stale.length ? ` · 지난 값이 남은 곳 ${stale.length}개 (주황)` : ''}</div>
      {blocks(report.markdown).map((b, bi) => {
        const loc = `b${bi}`
        const inserted = [...at.values()].filter((l) => l.location.startsWith(`${loc}+`))
        const body = b.startsWith('|') ? (
          <table style={{ borderCollapse: 'collapse', margin: '8px 0', fontVariantNumeric: 'tabular-nums' }}>
            <tbody>
              {b.split('\n').map((row, ri) => /^\|[\s:|-]+\|$/.test(row.trim()) ? null : (
                <tr key={ri}>
                  {cellsOf(row).map((cell, ci) => {
                    const l = `${loc}:r${ri}:c${ci}`
                    return <td key={ci} onClick={click(l)} title={at.get(l) ? `지난: ${cell}` : stale.find((p) => p.startsWith(`${l}:`))} style={{ border: `1px solid ${COLORS.grid}`, padding: '2px 10px', whiteSpace: 'nowrap', textAlign: ci === 0 ? 'left' : 'right', fontWeight: ri === 0 ? 600 : 400, ...mark(l) }}>{at.get(l)?.after ?? cell}</td>
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p onClick={click(loc)} title={at.get(loc) ? `지난: ${b}` : stale.filter((p) => p.startsWith(`${loc}:`)).join('\n') || undefined} style={{ margin: '8px 0', fontWeight: b.startsWith('#') ? 700 : 400, ...mark(loc) }}>
            {(at.get(loc)?.after ?? b).replace(/^#+\s*/, '')}
          </p>
        )
        return (
          <div key={bi}>
            {body}
            {inserted.map((l) => <p key={l.location} onClick={click(l.location)} style={{ margin: '8px 0', ...mark(l.location) }}>{l.after}</p>)}
          </div>
        )
      })}
      {stale.length > 0 && (
        <div style={{ fontSize: 12, color: '#9a5b00', borderTop: `1px solid ${COLORS.grid}`, paddingTop: 8 }}>
          {stale.map((p) => <div key={p}>{p}</div>)}
        </div>
      )}
    </section>
  )
}

function SheetGrid({ sheet, highlighted }: { sheet: Sheet; highlighted: Set<string | undefined> }) {
  const { rows, cols, byAddr } = useMemo(() => {
    const byAddr = new Map<string, Cell>(sheet.cells.map((c) => [c.address, c]))
    const rows = [...new Set(sheet.cells.map((c) => c.row))].sort((a, b) => a - b)
    const maxCol = Math.max(...sheet.cells.map((c) => c.col))
    const cols = Array.from({ length: maxCol }, (_, i) => String.fromCharCode(65 + i))
    return { rows, cols, byAddr }
  }, [sheet])
  useEffect(() => {
    const first = [...highlighted][0]
    if (first) document.getElementById(`cell-${first}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [highlighted])
  const td = { padding: '3px 8px', borderBottom: `1px solid ${COLORS.grid}`, whiteSpace: 'nowrap' as const, fontSize: 12 }
  return (
    <table style={{ borderCollapse: 'collapse', fontVariantNumeric: 'tabular-nums', background: '#fff', margin: 12 }}>
      <thead>
        <tr>
          <th style={{ ...td, color: COLORS.ink2 }} />
          {cols.map((c) => (
            <th key={c} style={{ ...td, color: COLORS.ink2, fontWeight: 400 }}>{c}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r}>
            <td style={{ ...td, color: COLORS.ink2 }}>{r}</td>
            {cols.map((c, i) => {
              const cell = byAddr.get(`${c}${r}`)
              const on = highlighted.has(`${c}${r}`)
              return (
                <td
                  key={c}
                  id={`cell-${c}${r}`}
                  style={{ ...td, textAlign: i === 0 ? 'left' : 'right', background: on ? '#fff3b0' : undefined, outline: on ? '2px solid #f2a600' : undefined, fontWeight: on ? 600 : 400 }}
                >
                  {cell?.text}
                </td>
              )
            })}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
