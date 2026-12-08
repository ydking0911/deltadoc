// 원인·전망 후보의 코드 부분 (기획서 v0.2 6절 4·5번, 7절 LLM 표). 원인과 전망은 AI가 지어내지 않는다.
// 코드가 사용자 자료를 문단으로 나눠 번호를 붙이고, LLM은 문단 번호와 후보 문장만 낸다. 출처 글은 코드가 번호로 꺼낸다.
// 없는 번호를 대거나, 후보 문장에 출처 문단에 없는 숫자가 있으면 버린다.
import type { Option } from '../shared/choices'
import type { SourceRef } from '../shared/sources'
import { numbersIn } from './check-numbers.ts'
import { blocks } from './report-lines.ts'

/**
 * 자료를 번호 붙인 문단으로 나눈다. 지난 보고서는 빈 줄로 나눈 블록(제목·표 제외)이고 p{n}은 blocks()[n-1]이다.
 * 메모는 한 줄이 한 문단이다.
 */
export function numberParagraphs(text: string, file: 'lastReport' | 'memo'): SourceRef[] {
  if (file === 'memo') {
    return text
      .split(/\r?\n/)
      .map((t) => t.trim())
      .flatMap((t, i) => (t ? [{ file, at: `p${i + 1}`, text: t }] : []))
  }
  return blocks(text).flatMap((b, i) => (b.startsWith('#') || b.startsWith('|') ? [] : [{ file, at: `p${i + 1}`, text: b }]))
}

/** LLM이 내는 후보 한 개. paragraphs는 문단 번호 ('memo:p2', 'lastReport:p6') */
export interface SourceCandidate {
  kind: 'cause' | 'outlook'
  label: string
  paragraphs: string[]
}

export interface CheckedSources {
  cause: Option[]
  outlook: Option[]
  /** 버린 후보와 이유. 화면에는 보이지 않고 기록에 남긴다 */
  dropped: { label: string; reason: string }[]
}

export function checkSources(cardId: string, candidates: SourceCandidate[], paragraphs: SourceRef[]): CheckedSources {
  const out: CheckedSources = { cause: [], outlook: [], dropped: [] }
  const byId = new Map(paragraphs.map((p) => [`${p.file}:${p.at}`, p]))
  for (const c of candidates) {
    const label = c.label.trim()
    const sources = c.paragraphs.map((id) => byId.get(id))
    const drop = (reason: string) => out.dropped.push({ label, reason })
    if (!label) {
      drop('빈 문장')
      continue
    }
    if (sources.length === 0 || sources.some((s) => s === undefined)) {
      drop(`없는 문단 번호 (${c.paragraphs.join(', ') || '번호 없음'})`)
      continue
    }
    const quoted = sources.flatMap((s) => numbersIn(s!.text))
    const invented = numbersIn(label).filter((n) => !quoted.some((q) => q.unit === n.unit && Math.abs(q.value) === Math.abs(n.value)))
    if (invented.length > 0) {
      drop(`출처에 없는 숫자 ${invented.map((n) => n.raw).join(', ')}`)
      continue
    }
    const list = out[c.kind]
    list.push({ id: `${cardId}/${c.kind}/${list.length + 1}`, label, sources: sources as SourceRef[], ai: true })
  }
  return out
}
