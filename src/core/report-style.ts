// 지난 보고서의 특징. 새로 쓰는 문장과 그래프가 이것을 따른다 (이슈 #81).
// 코드 규칙으로 읽는다. LLM을 쓰지 않는다.
import { blocks, isChartData } from './report-lines.ts'

export interface ReportStyle {
  /** 개조식: 수치 문장을 "광고 2Q24 +9% YoY", "- (YoY) …"처럼 끝맺음 없이 쓴다. 아니면 "…증가했습니다." 서술형 */
  bullets: boolean
  /** 글머리표 글자 ("- ", DOCX의 "▪ ") */
  mark: string
  /** 1% 이상 증감률의 소수 자리 (실제 IR "+9%" → 0, 합성 "4.1%" → 1). 1% 미만은 늘 한 자리 */
  places: number
  /** 보고서 차트 모양: 막대·꺾은선과 보여주는 기간 수. 차트가 없으면 없다 */
  chart?: { kind: 'bar' | 'line'; periods: number }
}

export function reportStyle(markdown: string): ReportStyle {
  const bs = blocks(markdown)
  // 숫자 문장만 본다(유의사항 같은 서술 문단은 문체를 정하지 않는다). DOCX는 글이 레이아웃 표 칸 안에 "<br>"로 이어져 있다
  const segs = bs
    .filter((b) => !isChartData(b))
    .flatMap((b) => b.split('\n').filter((l) => !l.startsWith('#')).flatMap((l) => l.split(/<br>|\s\|\s/)))
    .map((l) => l.replace(/^\|\s*|\s*\|$/g, '').trim())
    .filter((l) => /[+\-−]?\d[\d,.]*%/.test(l) && /[가-힣A-Za-z]/.test(l))
  const bullets = segs.filter((l) => !/다\.?$/.test(l)).length > segs.filter((l) => /다\.?$/.test(l)).length
  const mark = modeOf(segs.flatMap((l) => /^([-▪•·○■◦])\s/.exec(l)?.[1] ?? [])) ?? '-'
  const places = mode([...markdown.matchAll(/(\d+)(?:\.(\d+))?%(?!p)/g)].filter((m) => Number(m[1]) >= 1).map((m) => m[2]?.length ?? 0)) ?? 1
  // kordoc은 차트를 "**차트 (세로 막대형·꺾은선형)**" 다음 데이터 표로 읽는다. 가장 많이 쓴 모양을 고른다
  const charts = bs.flatMap((b, i) => {
    const m = /^\*\*차트 \(([^)]*)\)\*\*$/.exec(b)
    const data = bs[i + 1]
    if (!m || !data || !isChartData(data)) return []
    const kind = m[1]!.startsWith('꺾은선') ? 'line' : 'bar'
    return [`${kind}:${data.split('\n').length - 2}`]
  })
  const top = modeOf(charts)
  return { bullets, mark: `${mark} `, places, ...(top ? { chart: { kind: top.split(':')[0] as 'bar' | 'line', periods: Number(top.split(':')[1]) } } : {}) }
}

/** 부호를 붙인 증감률 "+9%", "-0.4%" */
export function signedPct(v: number, style: ReportStyle): string {
  const d = Math.abs(v) >= 1 ? style.places : 1
  const s = Math.abs(v).toLocaleString('ko-KR', { minimumFractionDigits: d, maximumFractionDigits: d })
  return `${v > 0 && Number(s) !== 0 ? '+' : v < 0 && Number(s) !== 0 ? '-' : ''}${s}%`
}

const modeOf = <T,>(xs: T[]) => {
  const n = new Map<T, number>()
  xs.forEach((x) => n.set(x, (n.get(x) ?? 0) + 1))
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
}
const mode = (xs: number[]) => modeOf(xs)
