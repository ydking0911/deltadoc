// 화면 (기획서 v0.2 4절, 13절 시나리오). ① 넣기 → ② 작업 → ③ 저장. 앱(Electron)과 웹 데모가 같이 쓴다.
// 파일 읽기·실행·저장은 '@bridge' 가 한다. 앱은 메인 프로세스(HWPX는 kordoc), 웹 데모는 브라우저 안(마크다운)이다.
import './theme.css'
import { bridge } from '@bridge'
import { useCallback, useEffect, useState } from 'react'
import { blocks } from '../core/report-lines'
import type { ChangeLine } from '../shared/changes'
import type { Loaded, NumbersFile as Numbers, ReportFile, RunOutput } from '../shared/run'
import { ReportDoc } from './ReportDoc'
import { Shell } from './ui'
import { Work } from './Work'

type Finish = Parameters<Parameters<typeof Work>[0]['onFinish']>[0]
type Report = ReportFile

export function App() {
  const [screen, setScreen] = useState<'input' | 'work' | 'save'>('input')
  const [numbers, setNumbers] = useState<Numbers | null>(null)
  const [report, setReport] = useState<Report | null>(null)
  const [memo, setMemo] = useState('')
  const [result, setResult] = useState<Finish | null>(null)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const finish = useCallback((r: Finish) => {
    setResult(r)
    setScreen('save')
  }, [])

  if (screen === 'work' && loaded && numbers) return <Work loaded={loaded} sheet={numbers.sheet} onFinish={finish} />
  if (screen === 'save' && loaded && result) return <Save loaded={loaded} result={result} onBack={() => setScreen('input')} />
  return (
    <Input
      numbers={numbers}
      report={report}
      memo={memo}
      setNumbers={setNumbers}
      setReport={setReport}
      setMemo={setMemo}
      onStart={() => {
        setLoaded({ numbersName: numbers!.name, input: numbers!.read.input, notes: numbers!.read.notes, reportName: report!.name, report: report!.text, memo })
        setScreen('work')
      }}
    />
  )
}

/** 파일 하나를 받는 줄. 끌어다 놓거나 눌러서 고른다 (안 보이는 파일 입력이 줄 전체를 덮는다) */
function Slot({ n, name, types, accept, file, facts, error, onFile }: { n: string; name: string; types: string; accept: string; file?: string; facts?: string; error?: string; onFile(f: File): void }) {
  const [over, setOver] = useState(false)
  return (
    <label className="slot" data-state={file ? 'ok' : 'empty'} data-over={over} onDragEnter={() => setOver(true)} onDragLeave={() => setOver(false)} onDrop={() => setOver(false)}>
      <input
        type="file"
        accept={accept}
        aria-label={name}
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = '' // 같은 파일을 다시 골라도 읽게 한다
          if (f) onFile(f)
        }}
      />
      <span className="slot-n">{n}</span>
      <span className="slot-name">
        {name}
        <small>{types}</small>
      </span>
      <span>
        {file ? <span className="slot-file">{file}</span> : <span className="slot-empty">파일을 여기에 놓으세요</span>}
        {file && facts && <div className="facts">{facts}</div>}
        {error && <div className="error-text">{error}</div>}
      </span>
      <span className="btn">{file ? '바꾸기' : '파일 고르기'}</span>
    </label>
  )
}

function Input(p: { numbers: Numbers | null; report: Report | null; memo: string; setNumbers(n: Numbers | null): void; setReport(r: Report): void; setMemo(m: string): void; onStart(): void }) {
  const [error, setError] = useState<{ numbers?: string; report?: string; sample?: string }>({})
  const [aiNote, setAiNote] = useState<string | null>(null)
  useEffect(() => {
    void bridge.aiNote?.().then(setAiNote)
  }, [])
  const pickNumbers = async (f: File) => {
    setError((e) => ({ ...e, numbers: undefined }))
    try {
      p.setNumbers(await bridge.loadNumbers(f))
    } catch (e) {
      p.setNumbers(null)
      setError((x) => ({ ...x, numbers: `${f.name}: ${(e as Error).message}` }))
    }
  }
  const pickReport = async (f: File) => {
    setError((e) => ({ ...e, report: undefined }))
    try {
      p.setReport(await bridge.loadReport(f))
    } catch (e) {
      setError((x) => ({ ...x, report: `${f.name}: ${(e as Error).message}` }))
    }
  }
  const fill = async (s: (typeof bridge.samples)[number]) => {
    setError({})
    try {
      const sample = await s.load()
      p.setNumbers(sample.numbers)
      p.setReport(sample.report)
      p.setMemo(sample.memo)
    } catch (e) {
      setError({ sample: `샘플 ${s.label}: ${(e as Error).message}` })
    }
  }
  return (
    <Shell phase={0}>
      <div className="scroll">
        <main className="intro">
          <h1>이번 분기 보고서 만들기</h1>
          <div className="slots">
            <Slot n="01" name="이번 분기 수치" types="xlsx · csv" accept=".xlsx,.csv" file={p.numbers?.name} facts={p.numbers?.read.notes.join(' · ')} error={error.numbers} onFile={pickNumbers} />
            <Slot
              n="02"
              name="지난 분기 보고서"
              types={bridge.reportAccept.replaceAll('.', '').replaceAll(',', ' · ')}
              accept={bridge.reportAccept}
              file={p.report?.name}
              facts={p.report ? (p.report.form ? [`양식 ${p.report.form.summary}`, ...p.report.form.stale.map((x) => `바꿀 곳: ${x}`)].join(' · ') : `블록 ${blocks(p.report.text).length}개`) : undefined}
              error={error.report}
              onFile={pickReport}
            />
            <label className="slot">
              <span className="slot-n">03</span>
              <span className="slot-name">
                메모
                <small>선택</small>
              </span>
              <textarea className="field" value={p.memo} onChange={(e) => p.setMemo(e.target.value)} rows={3} placeholder="이번 분기에 있었던 일. 원인·전망 후보는 이 메모와 지난 보고서의 문장에서만 찾습니다." />
            </label>
          </div>
          <div className="actions">
            샘플
            {bridge.samples.map((s) => (
              <button key={s.label} className="btn link" data-act="sample" onClick={() => fill(s)}>
                {s.label}
              </button>
            ))}
            <span className="spacer" />
            <button className="btn primary" data-act="start" disabled={!p.numbers || !p.report} onClick={p.onStart}>
              시작
            </button>
          </div>
          {error.sample ? <p className="error-text">{error.sample}</p> : <p className="sample-note">{bridge.sampleNote}</p>}
          {aiNote && <p className="sample-note">{aiNote}</p>}
        </main>
      </div>
    </Shell>
  )
}

/** 'b2:r2:c1' 같은 위치를 사람이 읽는 말로 바꾼다. 표의 r1 은 구분선(| --- |)이라 자료 행은 r2 부터다 */
function where(l: ChangeLine): string {
  const cell = l.location.match(/:r(\d+):c(\d+)$/)
  if (cell) return `표 ${cell[1] === '0' ? '머리' : `${Number(cell[1]) - 1}행`} ${Number(cell[2]) + 1}열`
  if (l.location.includes('+')) return '새 문단'
  return l.before.startsWith('#') ? '제목' : '문단'
}
const plain = (s: string) => s.replace(/^#+\s*/, '')

function Save({ loaded, result, onBack }: { loaded: Loaded; result: Finish; onBack(): void }) {
  const [view, setView] = useState<'list' | 'side'>('side')
  const [savedTo, setSavedTo] = useState('')
  if (result.error || !result.out) {
    return (
      <Shell phase={2}>
        <div className="scroll">
          <main className="failure">
            <h2>저장하지 못했습니다</h2>
            <p style={{ margin: 0, color: 'var(--tx-2)' }}>보고서 사본은 만들지 않았습니다. 원본은 그대로입니다.</p>
            <p>
              <b>{result.error?.step}</b> 단계 · {result.error?.message}
            </p>
            {result.error?.detail && <pre>{result.error.detail}</pre>}
            <button className="btn" data-act="back" onClick={onBack}>처음으로</button>
          </main>
        </div>
      </Shell>
    )
  }
  const out: RunOutput = result.out
  const table = out.lines.filter((l) => l.location.includes(':r'))
  const head = out.lines.filter((l) => !l.location.includes(':r') && l.before.startsWith('#'))
  const text = out.lines.filter((l) => !l.location.includes(':r') && !l.before.startsWith('#'))
  const save = async () => {
    try {
      const to = await bridge.save(loaded, out)
      if (to) setSavedTo(to)
    } catch (e) {
      setSavedTo(`저장하지 못했습니다: ${(e as Error).message}`)
    }
  }
  return (
    <Shell phase={2}>
      <div className="scroll">
        <main className="result">
          <div className="result-head">
            <h2>{bridge.outputName(loaded)}</h2>
            {out.form?.length ? (
              <span className="tag" style={{ color: 'var(--warn)' }}>숫자 검수 통과 · 양식 다른 곳 {out.form.length}</span>
            ) : (
              <span className="tag" style={{ color: 'var(--ok)' }}>검수 통과 · 원본 양식 그대로</span>
            )}
            <span className="spacer" />
            <button className="btn link" data-act="back" onClick={onBack}>처음으로</button>
            <button className="btn primary" data-act="save" onClick={save}>{bridge.saveLabel}</button>
          </div>
          {savedTo && <p className="saved-to">{savedTo}</p>}
          <dl className="summary">
            <div>
              <dt>고친 곳</dt>
              <dd>{out.lines.length}<small>표 {table.length} · 제목 {head.length} · 문장 {text.length}</small></dd>
            </div>
            <div>
              <dt>내가 고르지 않은 문장</dt>
              <dd>{text.filter((l) => l.choiceIds.length === 0).length}</dd>
            </div>
            <div>
              <dt>버린 AI 후보</dt>
              <dd>{result.dropped.length}</dd>
            </div>
            <div>
              <dt>걸린 시간</dt>
              <dd>{Math.floor(result.seconds / 60)}:{String(result.seconds % 60).padStart(2, '0')}</dd>
            </div>
          </dl>
          <div className="tabs">
            <button aria-pressed={view === 'side'} onClick={() => setView('side')}>지난 · 이번</button>
            <button aria-pressed={view === 'list'} onClick={() => setView('list')}>바뀐 곳 {out.lines.length}</button>
          </div>
          {view === 'list' ? (
            <table className="changes">
              <thead>
                <tr>
                  <th>위치</th>
                  <th>지난</th>
                  <th>이번</th>
                  <th>근거</th>
                </tr>
              </thead>
              <tbody>
                {out.lines.map((l) => (
                  <tr key={l.location}>
                    <td className="where">{where(l)}</td>
                    <td className="before">{plain(l.before) || '—'}</td>
                    <td>{plain(l.after)}</td>
                    <td className="basis">{l.basis.map((b) => <div key={b}>{b}</div>)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="compare">
              <div>
                <h3>{loaded.reportName}</h3>
                <ReportDoc markdown={loaded.report} lines={[]} />
              </div>
              <div>
                <h3>{bridge.outputName(loaded)}</h3>
                <ReportDoc markdown={loaded.report} lines={out.lines} />
              </div>
            </div>
          )}
          {out.form && out.form.length > 0 && (
            <details className="dropped" open>
              <summary>지난 보고서 양식과 다른 곳 {out.form.length}개</summary>
              {out.form.map((d) => <div key={d}>{d}</div>)}
            </details>
          )}
          {result.dropped.length > 0 && (
            <details className="dropped">
              <summary>코드 검사에서 버린 AI 후보 {result.dropped.length}개</summary>
              {result.dropped.map((d) => <div key={d}>{d}</div>)}
            </details>
          )}
        </main>
      </div>
    </Shell>
  )
}
