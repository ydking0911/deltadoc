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

export function ReportDoc({ markdown, lines, memo = '', pending, checked = false, calc = [], focus = [], onFocus }: Props) {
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
