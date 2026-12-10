// 웹 데모 (기획서 v0.2 4절 화면, 13절 시나리오). ① 넣기 → ② 작업 → ③ 저장.
// 앱과 다른 점: 보고서는 HWPX 대신 마크다운(kordoc이 바꾼 모양)을 넣고, 결과도 마크다운으로 내려받는다. 원인·전망 후보는 저장해 둔 예시 응답을 재생한다.
import { StrictMode, useCallback, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { blocks } from '../src/core/report-lines'
import { loadNumbers, samples, type Numbers } from './load'
import type { Loaded, RunOutput } from './run'
import { Work } from './work'

type Finish = Parameters<Parameters<typeof Work>[0]['onFinish']>[0]
const line = '#e7e7e7'
const ink2 = '#666'
const btn = (primary = false) => ({ padding: '8px 18px', borderRadius: 6, border: `1px solid ${primary ? '#191919' : '#ccc'}`, background: primary ? '#191919' : '#fff', color: primary ? '#fff' : '#191919', cursor: 'pointer' })

function App() {
  const [screen, setScreen] = useState<'input' | 'work' | 'save'>('input')
  const [numbers, setNumbers] = useState<Numbers | null>(null)
  const [report, setReport] = useState<{ name: string; text: string } | null>(null)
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

function Input(p: { numbers: Numbers | null; report: { name: string; text: string } | null; memo: string; setNumbers(n: Numbers | null): void; setReport(r: { name: string; text: string }): void; setMemo(m: string): void; onStart(): void }) {
  const [error, setError] = useState('')
  const pickNumbers = async (f?: File) => {
    if (!f) return
    setError('')
    try {
      p.setNumbers(await loadNumbers(f.name, await f.arrayBuffer()))
    } catch (e) {
      p.setNumbers(null)
      setError(`${f.name}: ${(e as Error).message}`)
    }
  }
  const field = { display: 'block', padding: 16, borderRadius: 8, boxShadow: `0 0 0 1px ${line}`, marginBottom: 14, background: '#fff' }
  return (
    <main style={{ maxWidth: 720, margin: '40px auto', padding: '0 20px' }}>
      <h1 style={{ fontSize: 22, marginBottom: 4 }}>deltadoc</h1>
      <p style={{ color: ink2, marginTop: 0 }}>이번 분기 수치와 지난 분기 보고서를 넣으면, 바뀐 숫자와 패턴 후보를 원본 칸과 함께 보여줍니다. 고른 것만 같은 양식의 보고서에 들어갑니다.</p>
      <label style={field}>
        <b>① 이번 분기 수치</b> <span style={{ color: ink2, fontSize: 12 }}>xlsx · csv</span>
        <input type="file" accept=".xlsx,.csv" style={{ display: 'block', marginTop: 8 }} onChange={(e) => pickNumbers(e.target.files?.[0])} />
        {p.numbers && (
          <ul style={{ fontSize: 12, color: ink2, margin: '8px 0 0', paddingLeft: 18 }}>
            <li><b style={{ color: '#191919' }}>{p.numbers.name}</b></li>
            {p.numbers.read.notes.map((n) => <li key={n}>{n}</li>)}
          </ul>
        )}
        {error && <div style={{ color: '#c0392b', fontSize: 12, marginTop: 6 }}>{error}</div>}
      </label>
      <label style={field}>
        <b>② 지난 분기 보고서</b> <span style={{ color: ink2, fontSize: 12 }}>md (앱에서는 HWPX를 kordoc으로 읽어 이 모양으로 바꿉니다)</span>
        <input type="file" accept=".md,.txt" style={{ display: 'block', marginTop: 8 }} onChange={async (e) => { const f = e.target.files?.[0]; if (f) p.setReport({ name: f.name, text: await f.text() }) }} />
        {p.report && <div style={{ fontSize: 12, color: ink2, marginTop: 8 }}><b style={{ color: '#191919' }}>{p.report.name}</b> · 블록 {blocks(p.report.text).length}개</div>}
      </label>
      <label style={field}>
        <b>③ 메모</b> <span style={{ color: ink2, fontSize: 12 }}>선택 · 이번 분기에 있었던 일. 원인·전망 후보는 이 메모와 지난 보고서의 문장에서만 찾습니다</span>
        <textarea value={p.memo} onChange={(e) => p.setMemo(e.target.value)} rows={3} style={{ display: 'block', width: '100%', marginTop: 8, padding: 8, border: '1px solid #ccc', borderRadius: 6, font: 'inherit' }} />
      </label>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <button style={btn(true)} disabled={!p.numbers || !p.report} onClick={p.onStart}>시작</button>
        {samples.map((s) => (
          <button
            key={s.label}
            style={btn()}
            onClick={async () => {
              p.setNumbers(await s.numbers())
              p.setReport(s.report)
              p.setMemo(s.memo)
            }}
          >
            샘플: {s.label}
          </button>
        ))}
        <span style={{ fontSize: 12, color: ink2 }}>한빛의 원인·전망 후보는 저장해 둔 예시 AI 응답입니다</span>
      </div>
    </main>
  )
}

function Save({ loaded, result, onBack }: { loaded: Loaded; result: Finish; onBack(): void }) {
  const [view, setView] = useState<'list' | 'side'>('list')
  if (result.error || !result.out) {
    return (
      <main style={{ maxWidth: 720, margin: '40px auto', padding: '0 20px' }}>
        <h2>저장하지 못했습니다</h2>
        <p><b>{result.error?.step}</b> 단계: {result.error?.message}</p>
        {result.error?.detail && <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, background: '#fafafa', padding: 10 }}>{result.error.detail}</pre>}
        <p style={{ color: ink2, fontSize: 13 }}>보고서 사본은 만들지 않았습니다. 원본은 그대로입니다.</p>
        <button style={btn()} onClick={onBack}>처음으로</button>
      </main>
    )
  }
  const out: RunOutput = result.out
  const table = out.lines.filter((l) => l.location.includes(':r'))
  const head = out.lines.filter((l) => l.before.startsWith('#'))
  const text = out.lines.filter((l) => !l.location.includes(':r') && !l.before.startsWith('#'))
  const name = `${loaded.reportName.replace(/\.\w+$/, '')}.이번분기.md`
  const download = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([out.markdown], { type: 'text/markdown' }))
    a.download = name
    a.click()
  }
  const stat = (label: string, value: string) => (
    <div style={{ padding: '10px 14px', borderRadius: 8, boxShadow: `0 0 0 1px ${line}` }}>
      <div style={{ fontSize: 12, color: ink2 }}>{label}</div>
      <b style={{ fontSize: 20 }}>{value}</b>
    </div>
  )
  return (
    <main style={{ maxWidth: 1100, margin: '30px auto', padding: '0 20px' }}>
      <h2 style={{ marginBottom: 4 }}>저장했습니다 · {name}</h2>
      <p style={{ color: ink2, marginTop: 0, fontSize: 13 }}>원본은 그대로 두고 사본에만 썼습니다. 저장한 파일을 다시 읽어 바뀐 곳이 모두 들어갔는지 대조했습니다.</p>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 10, margin: '16px 0' }}>
        {stat('고친 곳', `표 ${table.length} · 제목 ${head.length} · 문장 ${text.length}`)}
        {stat('걸린 시간', `${Math.floor(result.seconds / 60)}분 ${result.seconds % 60}초`)}
        {stat('숫자 검수', '통과')}
        {stat('내가 고르지 않은 문장', `${text.filter((l) => l.choiceIds.length === 0).length}개`)}
        {stat('코드 검사에서 버린 AI 후보', `${result.dropped.length}개`)}
      </div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <button style={btn(view === 'list')} onClick={() => setView('list')}>바뀐 곳</button>
        <button style={btn(view === 'side')} onClick={() => setView('side')}>지난 | 이번 나란히</button>
        <button style={btn()} onClick={download}>마크다운 내려받기</button>
        <button style={{ ...btn(), marginLeft: 'auto' }} onClick={onBack}>처음으로</button>
      </div>
      {view === 'list' ? (
        <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 13 }}>
          <thead>
            <tr style={{ textAlign: 'left', color: ink2 }}>
              <th style={{ padding: 6 }}>위치</th><th>지난</th><th>이번</th><th>근거</th>
            </tr>
          </thead>
          <tbody>
            {out.lines.map((l) => (
              <tr key={l.location} style={{ borderTop: `1px solid ${line}`, verticalAlign: 'top' }}>
                <td style={{ padding: 6, color: ink2, whiteSpace: 'nowrap' }}>{l.location}</td>
                <td style={{ padding: 6, color: ink2 }}>{l.before || '(새 문단)'}</td>
                <td style={{ padding: 6 }}>{l.after}</td>
                <td style={{ padding: 6, fontSize: 11, color: ink2 }}>{l.basis.join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
          {[loaded.report, out.markdown].map((md, i) => (
            <pre key={i} style={{ whiteSpace: 'pre-wrap', fontSize: 12, lineHeight: 1.6, background: i ? '#f3fbf6' : '#fafafa', padding: 12, borderRadius: 8, margin: 0 }}>
              <b>{i ? '이번 분기' : '지난 분기'}</b>
              {'\n'}
              {md}
            </pre>
          ))}
        </div>
      )}
      {result.dropped.length > 0 && (
        <details style={{ marginTop: 16, fontSize: 12 }}>
          <summary>코드 검사에서 버린 AI 후보</summary>
          {result.dropped.map((d) => <div key={d}>{d}</div>)}
        </details>
      )}
    </main>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
