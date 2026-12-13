// 보고서를 문서 모양으로 그리고 수정 줄을 얹는다. 작업 화면(고치는 중)과 저장 화면(지난·이번 비교)이 같이 쓴다.
// 바뀐 곳은 초록, 반영 전 미리보기는 보라, 검수를 통과하면 ✓. 바뀐 곳을 누르면 근거가 된 원본 위치를 onFocus 로 넘긴다.
import type { CalcResult } from '../core/calculate'
import { numberParagraphs } from '../core/find-sources'
import { blocks } from '../core/report-lines'
import type { ChangeLine } from '../shared/changes'
import type { ChartSpec } from '../shared/charts'
import { ChartView } from './charts/ChartView'
import { DARK } from './charts/to-echarts'
import type { SourceRef } from '../shared/sources'

interface Props {
  markdown: string
  lines: ChangeLine[]
  memo?: string
  pending?: Set<string>
  checked?: boolean
  calc?: CalcResult[]
  focus?: SourceRef[]
  onFocus?: (sources: SourceRef[]) => void
  /** 아직 채우지 않은 블록. 제목은 양식이라 보이고, 나머지는 빈 자리로 그린다 (작업 화면에서 위에서부터 채워지는 것을 보인다) */
  blank?: (block: number) => boolean
  /** 데이터를 놓을 자리. open이면 끌어다 놓을 수 있다 */
  drops?: { location: string; label: string; before: string; open: boolean; cards: { id: string; title: string }[] }[]
  onDrop?: (location: string, cardId: string) => void
  onLift?: (cardId: string) => void
}

const cells = (row: string) => row.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
const isRule = (row: string) => /^\|[\s:|-]+\|$/.test(row.trim())

/** 넣은 그래프(```chart 블록)나 표. 고칠 칸이 없는 새 블록이다 */
function ViewBlock({ text }: { text: string }) {
  if (text.startsWith('```chart')) {
    const spec = JSON.parse(text.replace(/^```chart\n|\n```$/g, '')) as ChartSpec
    return (
      <figure className="doc-chart">
        <figcaption>{spec.title}</figcaption>
        <ChartView spec={spec} height={spec.kind === 'bar-line' ? 260 : 220} palette={DARK} />
      </figure>
    )
  }
  return (
    <table>
      <tbody>
        {text.split('\n').filter((r) => !isRule(r)).map((row, ri) => (
          <tr key={ri}>{cells(row).map((c, ci) => <td key={ci}>{c}</td>)}</tr>
        ))}
      </tbody>
    </table>
  )
}
const isView = (text: string) => text.startsWith('```chart') || text.startsWith('|')

export function ReportDoc({ markdown, lines, memo = '', pending, checked = false, calc = [], focus = [], onFocus, blank, drops = [], onDrop, onLift }: Props) {
  const dropsAt = (bi: number) =>
    drops.filter((d) => Number(/^b(\d+)/.exec(d.location)?.[1]) === bi).map((d) => (
      <div
        key={d.location}
        className="drop"
        data-open={d.open || undefined}
        data-cursor={`report:${d.location}`}
        onDragOver={(e) => d.open && e.preventDefault()}
        onDrop={(e) => {
          const id = e.dataTransfer.getData('text/card')
          if (id) onDrop?.(d.location, id)
        }}
      >
        <span className="drop-label">{d.cards.length ? '이 데이터가 들어갈 자리' : '데이터를 놓을 자리'}{d.before && ` · 지난: ${d.before.replace(/^\s*[-*▪•·]\s*/, '').slice(0, 40)}`}</span>
        {d.cards.map((c) => (
          <button key={c.id} className="chip" title={d.open ? '누르면 뺍니다' : undefined} onClick={() => onLift?.(c.id)}>{c.title}</button>
        ))}
      </div>
    ))
  const at = new Map(lines.map((l) => [l.location, l]))
  const byId = new Map(calc.map((c) => [c.id, c]))
  const focused = new Set(focus.filter((f) => f.file !== 'numbers').map((f) => `${f.file}:${f.at}`))
  const cls = (loc: string, extra = '') => [extra, at.has(loc) ? (pending?.has(loc) ? 'chg pending' : 'chg') : ''].filter(Boolean).join(' ') || undefined
  const pick = (loc: string) => () => {
    const l = at.get(loc)
    if (l) onFocus?.(l.basis.flatMap((id) => byId.get(id)?.sources ?? []))
  }
  const mark = (loc: string) => (checked && at.has(loc) ? <span className="tick">✓</span> : null)
  return (
    <>
      <div className="doc">
        {blocks(markdown).map((b, bi) => {
          const loc = `b${bi}`
          const added = lines.filter((l) => l.location.startsWith(`${loc}+`)) // 이 블록 뒤에 넣는 새 문단 (항목마다 하나)
          const heading = b.startsWith('# ') ? 'h1' : b.startsWith('#') ? 'h2' : ''
          if (blank?.(bi) && !heading)
            return (
              <div key={bi}>
                {!drops.some((d) => d.location === loc) && <div className="doc-slot" data-cursor={`report:${loc}`} />}
                {dropsAt(bi)}
              </div>
            )
          return (
            <div key={bi}>
              {b.startsWith('```chart') ? (
                <ViewBlock text={b} />
              ) : b.startsWith('|') ? (
                <table>
                  <tbody>
                    {b.split('\n').map((row, ri) =>
                      isRule(row) ? null : (
                        <tr key={ri}>
                          {cells(row).map((cell, ci) => {
                            const l = `${loc}:r${ri}:c${ci}`
                            return (
                              <td key={ci} data-cursor={`report:${l}`} className={cls(l)} title={at.has(l) ? `지난: ${cell}` : undefined} onClick={pick(l)}>
                                {at.get(l)?.after ?? cell}
                                {mark(l)}
                              </td>
                            )
                          })}
                        </tr>
                      ),
                    )}
                  </tbody>
                </table>
              ) : (
                <p data-cursor={`report:${loc}`} className={cls(loc, [heading, focused.has(`lastReport:p${bi + 1}`) ? 'src-hit' : ''].filter(Boolean).join(' '))} title={at.has(loc) ? `지난: ${b}` : undefined} onClick={pick(loc)}>
                  {(at.get(loc)?.after ?? b).replace(/^#+\s*/, '')}
                  {mark(loc)}
                </p>
              )}
              {added.map((l) =>
                isView(l.after) ? (
                  <div key={l.location} data-cursor={`report:${l.location}`} className={cls(l.location, 'doc-view')}>
                    <ViewBlock text={l.after} />
                  </div>
                ) : (
                  <p key={l.location} data-cursor={`report:${l.location}`} className={cls(l.location)}>
                    {l.after}
                    {mark(l.location)}
                  </p>
                ),
              )}
              {dropsAt(bi)}
            </div>
          )
        })}
      </div>
      {memo.trim() && (
        <div className="note">
          <div className="note-title">메모 · 이번 분기에 있었던 일</div>
          {numberParagraphs(memo, 'memo').map((p) => (
            <div key={p.at} className={focused.has(`memo:${p.at}`) ? 'src-hit' : undefined}>
              <span className="mono" style={{ color: 'var(--tx-3)', marginRight: 8 }}>{p.at}</span>
              {p.text}
            </div>
          ))}
        </div>
      )}
    </>
  )
}
