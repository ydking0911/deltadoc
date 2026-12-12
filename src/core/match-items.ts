// 항목 맞추기 (기획서 v0.2 7절 2단계)의 코드 부분. 수치 파일의 항목과 보고서의 항목을 짝짓는다.
// 순서: 이름이 같다 → 띄어쓰기·괄호를 빼면 같다 → config 이름 짝(매출 = 영업수익). 후보가 둘 이상이면 추측하지 않고 남긴다.
// 남은 것은 LLM 짝 후보나 사용자가 정한다. LLM이 낸 짝은 verifyPairs 로 두 이름이 원문에 글자 그대로 있는지 본다.
import { BULLET, FIGURE, period } from './report-lines.ts'

export interface ItemPair {
  numbers: string // 수치 파일의 항목 이름 (원문 그대로)
  report: string // 보고서의 항목 이름 (원문 그대로)
  how: 'same' | 'normalized' | 'alias' | 'llm'
}

export interface MatchResult {
  pairs: ItemPair[]
  /** 짝을 못 찾은 보고서 항목. 후보가 여럿이라 못 정한 것은 ambiguous 에 따로 둔다 */
  unmatched: string[]
  ambiguous: { report: string; candidates: string[] }[]
}

/** 띄어쓰기와 괄호 안 글자를 뺀다. 당기순이익(손실) → 당기순이익 */
export function normalize(name: string): string {
  return name.replace(/\([^)]*\)/g, '').replace(/\s+/g, '')
}

export function matchItems(numberItems: string[], reportItems: string[], aliases: string[][] = []): MatchResult {
  const used = new Set<string>()
  const result: MatchResult = { pairs: [], unmatched: [], ambiguous: [] }
  const groupOf = (n: string) => aliases.find((g) => g.some((a) => normalize(a) === n))?.map(normalize) ?? []

  for (const report of reportItems) {
    const r = normalize(report)
    const steps: [ItemPair['how'], (n: string) => boolean][] = [
      ['same', (n) => n === report],
      ['normalized', (n) => normalize(n) === r],
      ['alias', (n) => groupOf(r).includes(normalize(n))],
    ]
    let done = false
    for (const [how, test] of steps) {
      const candidates = numberItems.filter((n) => !used.has(n) && test(n))
      if (candidates.length === 1) {
        used.add(candidates[0]!)
        result.pairs.push({ numbers: candidates[0]!, report, how })
        done = true
        break
      }
      if (candidates.length > 1) {
        result.ambiguous.push({ report, candidates })
        done = true
        break
      }
    }
    if (!done) result.unmatched.push(report)
  }
  return result
}

/** LLM이 낸 짝 중 두 이름이 원문에 글자 그대로 있는 것만 남긴다 (기획서 7절 LLM 표의 코드 검사) */
export function verifyPairs(pairs: { numbers: string; report: string }[], numberItems: string[], reportText: string): ItemPair[] {
  return pairs
    .filter((p) => numberItems.includes(p.numbers) && p.report.trim() !== '' && reportText.includes(p.report))
    .map((p) => ({ ...p, how: 'llm' as const }))
}

/** 보고서 마크다운(kordoc parse 결과)의 표에서 첫 열 항목 이름과 한 줄 수치의 항목 이름을 꺼낸다. 머리 행과 구분 행은 뺀다 */
export function reportItemsFromMarkdown(markdown: string): string[] {
  const items: string[] = []
  let headerSeen = false
  let heading = ''
  for (const line of markdown.split('\n')) {
    const t = line.trim()
    if (!t.startsWith('|')) {
      headerSeen = false
      // 한 줄 수치("광고 2Q24 +9% YoY, +10% QoQ")의 항목 이름. 표에 없는 하위 항목이 여기에만 나온다.
      // 이름 없이 기간부터 쓴 줄("2Q24 +9% YoY")은 바로 위 제목("#### 광고")이 이름이다 (DOCX 레이아웃 표)
      if (t.startsWith('#')) heading = t.replace(/^#+\s*/, '')
      const name = figureName(t) ?? (/^([1-4]Q\d{2}|[1-4]분기)\s/.test(t) && new RegExp(FIGURE.source).test(t) && heading && heading.length <= 20 && !/\d/.test(heading) ? heading : undefined)
      if (name && !items.includes(name)) items.push(name)
      continue
    }
    const first = t.split('|')[1]?.trim() ?? ''
    if (/^:?-+:?$/.test(first)) continue // 구분 행
    if (!headerSeen) {
      headerSeen = true // 표의 첫 행은 머리
      continue
    }
    // 차트 데이터 표의 행 이름은 기간이다("2Q23"). 항목이 아니다
    if (first && !period(first) && !items.includes(first)) items.push(first)
  }
  return items
}

/** 한 줄 수치의 증감률 앞 이름. 기간(2Q24, 3분기)은 뺀다. 제목·글머리표·문장(마침표가 있는 것)은 아니다 */
function figureName(line: string): string | undefined {
  if (line.startsWith('#') || BULLET.test(line)) return undefined
  const first = line.search(new RegExp(FIGURE.source))
  if (first <= 0) return undefined
  const name = line.slice(0, first).replace(/\b[1-4]Q\d{2}\b|[1-4]분기|FY\d{2}/g, '').trim()
  return name && !/[.\d%/]/.test(name) && name.length <= 20 ? name : undefined
}
