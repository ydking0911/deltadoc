// ④가 ②의 양식을 지켰는지 본다. 내용(글·숫자)은 ③에 따라 달라도 되고, 쪽·칸·크기·머리글은 같아야 한다.
import type { FormSlot, ReportForm } from '../shared/form'
import { blocks, isChartData, period } from './report-lines.ts'

/** 글이 이만큼 넘게 길어지면 칸을 넘칠 수 있다 */
const GROW = 1.3

/**
 * 쪽을 모르는 형식(HWPX를 kordoc으로 읽은 것, MD)의 양식. 가장 큰 제목 두 단계로 절을 나눈다.
 * ponytail: HWPX의 쪽·칸 너비는 아직 안 읽는다. 쪽이 넘치는지는 절마다 더한 그래프·표와 늘어난 글로 본다
 */
export function formFromMarkdown(markdown: string): ReportForm {
  const bs = blocks(markdown)
  const levels = [...new Set(bs.flatMap((b) => /^(#+)\s/.exec(b)?.[1]!.length ?? []))].sort().slice(0, 2)
  let page = 0
  const slots = bs.flatMap((md, i): FormSlot[] => {
    const h = /^(#+)\s/.exec(md)?.[1]!.length
    if (h !== undefined && levels.includes(h)) page++
    if (/^\*\*차트/.test(md)) return []
    const kind = h !== undefined ? 'heading' : md.startsWith('```') || isChartData(md) ? 'chart' : md.startsWith('|') ? 'table' : 'text'
    return [{ location: `b${i}`, kind, page: Math.max(page, 1), width: 0, md }]
  })
  return { unit: '절', pages: Math.max(page, 1), header: [], footer: [], slots }
}

/** 양식 요약 한 줄. 넣기 화면과 파이프라인이 보인다 */
export function formSummary(f: ReportForm): string {
  const n = (k: FormSlot['kind']) => f.slots.filter((s) => s.kind === k).length
  return [
    `${f.pages}${f.unit}${f.page ? `(${f.page.landscape ? '가로' : '세로'})` : ''}`,
    `제목 ${n('heading')} · 글 ${n('text')} · 표 ${n('table')} · 차트 ${n('chart')}`,
    ...(f.header.length ? [`머리글 "${f.header.join(' / ')}"`] : []),
  ].join(' · ')
}

/** 양식에서 지난 기간 이름(머리글, 날짜)처럼 ④에서 바뀌어야 하는 곳. 맨 처음에 보인다 */
export function formStale(f: ReportForm): string[] {
  const out: string[] = []
  for (const h of [...f.header, ...f.footer]) if (PERIOD.test(h)) out.push(`머리글·바닥글의 기간 "${h}"`)
  for (const s of f.slots) {
    const date = DATE.exec(s.md)?.[0]
    if (date && s.page === 1) out.push(`${s.page}쪽 날짜 "${date}"`)
  }
  return out
}

/**
 * 양식 대조. last는 ②의 기간(예: 2Q24).
 * 쪽 수·크기, 쪽마다 차트·표 수(더한 것은 넘친다), 글 칸 수(빈 칸), 쪽의 글 길이, 차트 크기, 머리글·날짜의 지난 기간을 본다
 */
export function checkForm(before: ReportForm, after: ReportForm, last: string): string[] {
  const out: string[] = []
  const u = before.unit
  if (after.pages !== before.pages) out.push(`${u} 수가 ${before.pages}에서 ${after.pages}로 바뀌었다`)
  if (before.page && (after.page?.w !== before.page.w || after.page?.h !== before.page.h)) out.push('쪽 크기·방향이 바뀌었다')
  for (let p = 1; p <= Math.max(before.pages, after.pages); p++) {
    const [a, b] = [before, after].map((f) => f.slots.filter((s) => s.page === p))
    const count = (xs: FormSlot[], k: FormSlot['kind']) => xs.filter((s) => s.kind === k).length
    for (const [k, name] of [['chart', '차트'], ['table', '표']] as const) {
      if (count(b!, k) > count(a!, k)) out.push(`${p}${u}에 양식에 없는 ${name} ${count(b!, k) - count(a!, k)}개를 더했다${u === '쪽' ? ' (쪽이 넘친다)' : ''}`)
    }
    if (count(b!, 'heading') !== count(a!, 'heading')) out.push(`${p}${u} 제목 수가 ${count(a!, 'heading')}에서 ${count(b!, 'heading')}로 바뀌었다`)
    if (count(b!, 'text') > count(a!, 'text')) out.push(`${p}${u}에 양식에 없는 글 칸 ${count(b!, 'text') - count(a!, 'text')}개를 더했다`)
    if (count(b!, 'text') < count(a!, 'text')) out.push(`${p}${u} 글 칸 ${count(a!, 'text') - count(b!, 'text')}개가 비었다`)
    const len = (xs: FormSlot[]) => xs.filter((s) => s.kind === 'text').reduce((n, s) => n + s.md.length, 0)
    if (len(b!) > len(a!) * GROW + 20) out.push(`${p}${u} 글이 ${len(a!)}자에서 ${len(b!)}자로 늘었다 (칸을 넘칠 수 있다)`)
    // 같은 쪽 같은 순서의 차트끼리 크기를 견준다
    const charts = (xs: FormSlot[]) => xs.filter((s) => s.size)
    // 차트의 마지막 기간(마지막 행)에 빈 값이 있으면 막대가 빠져 보인다
    for (const c of b!.filter((s) => s.kind === 'chart')) {
      const row = c.md.split('\n').filter((l) => l.startsWith('|')).at(-1)?.split('|').slice(1, -1) ?? []
      if (row.slice(1).some((x) => !x.trim())) out.push(`${p}${u} 차트의 마지막 기간 값이 비었다 (${row[0]!.trim()})`)
    }
    charts(b!).forEach((c, i) => {
      const was = charts(a!)[i]
      if (c.size && c.width && c.size.cx / 635 > c.width) out.push(`${p}${u} 차트가 칸 너비를 넘는다`)
      else if (was?.size && (c.size!.cx > was.size.cx || c.size!.cy > was.size.cy)) out.push(`${p}${u} 차트가 양식보다 크다`)
    })
  }
  for (const h of [...after.header, ...after.footer]) if (mentions(h, last)) out.push(`머리글·바닥글이 지난 기간 그대로다: "${h}"`)
  const dates = (f: ReportForm) => f.slots.flatMap((s) => DATE.exec(s.md)?.[0] ?? [])
  for (const d of dates(after)) if (dates(before).includes(d)) out.push(`날짜가 지난 보고서 그대로다: "${d}"`)
  return [...new Set(out)]
}

const PERIOD = /[1-4]Q\s*'?\d{2}|\d{4}년\s*[1-4]분기|[1-4]분기/
const DATE = /(?:19|20)\d{2}\s*[.년/-]\s*\d{1,2}\s*[.월/-]\s*\d{1,2}\s*일?/

/** 글에 그 기간 이름이 있는가: "2Q24", "2Q 2024", "2024년 2분기" */
function mentions(text: string, label: string): boolean {
  const p = period(label)
  if (!p?.q || p.y === undefined) return text.includes(label)
  const yy = String(p.y).padStart(2, '0')
  return new RegExp(`${p.q}Q\\s*'?(20)?${yy}\\b|20${yy}년\\s*${p.q}분기`).test(text)
}
