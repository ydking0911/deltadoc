// DOCX 보고서를 읽고 제자리에서 고친다 (#79). kordoc은 DOCX를 고치지 못해 직접 한다.
// 읽을 때 마크다운 블록마다 XML 자리를 기억하고, 고칠 때 수정 줄(ChangeLine)의 위치(b{n}, b{n}:l0, b{n}:r{r}:c{c}, b{n}+…)를 그 자리로 옮긴다.
// 원본의 양식은 건드리지 않는다: 글은 바뀐 글자만 그 글자가 있던 런에서 바꾸고, 새 문단·표·차트는 보고서에 있는 것을 본떠 만든다.
import JSZip from 'jszip'
import type { ChangeLine } from '../../shared/changes'
import type { FormSlot, ReportForm } from '../../shared/form'

interface Node {
  name: string
  start: number
  /** 여는 태그 끝 */
  open: number
  /** 닫는 태그 시작 (빈 태그면 end) */
  close: number
  end: number
  children: Node[]
}

/** 블록의 XML 자리 */
type Where =
  | { kind: 'p'; node: Node; heading: number }
  | { kind: 'table'; node: Node; rows: Node[][] }
  | { kind: 'caption'; node: Node }
  | { kind: 'chart'; node: Node; part: string }

const CHART_REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart'
const CHART_TYPE = 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml'

// ---------- XML ----------

function parseXml(xml: string, from = 0, to = xml.length): Node[] {
  const root: Node = { name: '', start: from, open: from, close: to, end: to, children: [] }
  const stack = [root]
  const tag = /<(\/?)([A-Za-z][\w.:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g
  tag.lastIndex = from
  for (let m = tag.exec(xml); m && m.index < to; m = tag.exec(xml)) {
    const [all, closing, name, , self] = m
    const top = stack.at(-1)!
    if (closing) {
      // 닫는 태그: 같은 이름까지 올라간다
      const i = stack.map((n) => n.name).lastIndexOf(name!)
      if (i <= 0) continue
      for (const n of stack.slice(i)) {
        n.close = m.index
        n.end = m.index + all.length
      }
      stack.length = i
      continue
    }
    const node: Node = { name: name!, start: m.index, open: m.index + all.length, close: m.index + all.length, end: m.index + all.length, children: [] }
    top.children.push(node)
    if (!self) stack.push(node)
  }
  return root.children
}

const kids = (n: Node, name: string) => n.children.filter((c) => c.name === name)
function find(n: Node, name: string, skip: string[] = []): Node[] {
  const out: Node[] = []
  const walk = (x: Node) => {
    for (const c of x.children) {
      if (skip.includes(c.name)) continue
      if (c.name === name) out.push(c)
      walk(c)
    }
  }
  walk(n)
  return out
}
const inner = (xml: string, n: Node) => xml.slice(n.open, n.close)
const outer = (xml: string, n: Node) => xml.slice(n.start, n.end)
const attr = (xml: string, n: Node, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(xml.slice(n.start, n.open))?.[1]
const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** 문단의 글자 조각: w:t는 고칠 수 있고, 탭·줄바꿈은 빈칸 한 글자로 읽고 고치지 않는다 */
interface Piece {
  t?: Node
  text: string
}
function pieces(xml: string, p: Node): Piece[] {
  const out: Piece[] = []
  const walk = (x: Node) => {
    for (const c of x.children) {
      // 그림·글상자 안의 글과 호환용 대체 글은 문단 글이 아니다
      if (c.name === 'w:drawing' || c.name === 'mc:Fallback' || c.name === 'w:pict' || c.name === 'w:del') continue
      if (c.name === 'w:t') out.push({ t: c, text: unesc(inner(xml, c)) })
      else if (c.name === 'w:tab' || c.name === 'w:br' || c.name === 'w:cr') out.push({ text: ' ' })
      else walk(c)
    }
  }
  walk(p)
  return out
}
const textOf = (xml: string, p: Node) => pieces(xml, p).map((x) => x.text).join('')

// ---------- 읽기 ----------

interface Read {
  xml: string
  blocks: { md: string; where: Where }[]
  charts: Map<string, string>
}

async function load(data: Uint8Array) {
  const zip = await JSZip.loadAsync(data)
  const xml = await zip.file('word/document.xml')!.async('string')
  const rels = (await zip.file('word/_rels/document.xml.rels')?.async('string')) ?? ''
  const target = new Map([...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => [/Id="([^"]+)"/.exec(m[0])?.[1] ?? '', /Target="([^"]+)"/.exec(m[0])?.[1] ?? '']))
  const charts = new Map<string, string>()
  for (const [id, t] of target) if (/charts\/chart\d+\.xml$/.test(t)) charts.set(id, `word/${t.replace(/^\/?word\//, '')}`)
  const chartXml = new Map<string, string>()
  for (const part of charts.values()) chartXml.set(part, (await zip.file(part)?.async('string')) ?? '')
  return { zip, xml, rels, charts, chartXml }
}

function read(xml: string, charts: Map<string, string>, chartXml: Map<string, string>): Read {
  const body = parseXml(xml).flatMap((n) => find(n, 'w:body'))[0]
  if (!body) throw new Error('DOCX 본문(w:body)을 찾지 못했습니다')
  const blocks: { md: string; where: Where }[] = []

  // 제목: 짧고 모두 굵은 문단. 글자 크기가 큰 순서로 #, ##, ### 을 붙인다
  const headingSize = (p: Node): number | undefined => {
    const t = textOf(xml, p).trim()
    if (!t || t.length > 30 || /%/.test(t) || t.startsWith('(')) return undefined
    const runs = find(p, 'w:r', ['w:drawing']).filter((r) => find(r, 'w:t').length)
    const style = attr(xml, find(p, 'w:pStyle')[0] ?? p, 'w:val') ?? ''
    if (/heading|제목/i.test(style)) return 100 - Number(/\d/.exec(style)?.[0] ?? 1)
    if (!runs.length || !runs.every((r) => find(r, 'w:b').some((b) => attr(xml, b, 'w:val') !== '0'))) return undefined
    return Math.max(0, ...runs.flatMap((r) => find(r, 'w:sz').map((s) => Number(attr(xml, s, 'w:val') ?? 0))))
  }
  const allParas = find(body, 'w:p')
  const sizes = [...new Set(allParas.flatMap((p) => headingSize(p) ?? []))].sort((a, b) => b - a)

  const para = (p: Node) => {
    const t = textOf(xml, p).trim()
    if (t) {
      const size = headingSize(p)
      const level = size === undefined ? 0 : Math.min(sizes.indexOf(size) + 1, 6)
      blocks.push({ md: `${level ? `${'#'.repeat(level)} ` : ''}${t}`, where: { kind: 'p', node: p, heading: level } })
    }
    for (const c of find(p, 'c:chart')) {
      const part = charts.get(attr(xml, c, 'r:id') ?? '')
      const cx = part && chartXml.get(part)
      if (!part || !cx) continue
      const data = chartData(cx)
      blocks.push({ md: `**차트 (${data.kinds.join('·')})**`, where: { kind: 'caption', node: p } })
      const rows = [['항목', ...data.series.map((s) => s.name)], ...data.cats.map((cat, i) => [cat, ...data.series.map((s) => s.values[i] ?? '')])]
      blocks.push({ md: mdTable(rows), where: { kind: 'chart', node: p, part } })
    }
  }
  const cellText = (tc: Node) => kids(tc, 'w:p').map((p) => textOf(xml, p).trim()).filter(Boolean).join('<br>')
  const table = (tbl: Node) => {
    const rows = kids(tbl, 'w:tr').map((tr) => kids(tr, 'w:tc'))
    const texts = rows.map((r) => r.map(cellText))
    // 숫자 표인가: 첫 행·첫 열을 뺀 칸의 절반 이상이 숫자. 아니면 레이아웃 표라 칸 안의 문단을 차례로 푼다
    const body = texts.slice(1).flatMap((r) => r.slice(1)).filter(Boolean)
    const numeric = body.filter((t) => /^[(+\-−]?[\d,.]+\)?(%p?t?|%)?$|^-$/.test(t)).length
    if (rows.length > 1 && body.length >= 2 && numeric * 2 >= body.length) {
      blocks.push({ md: mdTable(texts), where: { kind: 'table', node: tbl, rows } })
      return
    }
    for (const r of rows) for (const tc of r) for (const c of tc.children) c.name === 'w:p' ? para(c) : c.name === 'w:tbl' ? table(c) : undefined
  }
  for (const c of body.children) c.name === 'w:p' ? para(c) : c.name === 'w:tbl' ? table(c) : undefined
  return { xml, blocks, charts }
}

function mdTable(rows: string[][]): string {
  const width = Math.max(...rows.map((r) => r.length))
  const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => (r[i] ?? '').replace(/\|/g, '\\|')).join(' | ')} |`
  return [line(rows[0]!), line(rows[0]!.map(() => '---').concat(Array(width - rows[0]!.length).fill('---'))), ...rows.slice(1).map(line)].join('\n')
}

/** 차트 XML의 계열 이름·항목·값 (캐시). 혼합 차트는 막대·꺾은선 계열을 차례로 */
function chartData(cx: string) {
  const nodes = parseXml(cx)
  const plot = nodes.flatMap((n) => find(n, 'c:plotArea'))[0]
  const groups = plot ? plot.children.filter((c) => /Chart$/.test(c.name)) : []
  const kinds = [...new Set(groups.map((g) => kindName(cx, g)))]
  const pts = (n: Node | undefined) => {
    const out: string[] = []
    for (const pt of n ? find(n, 'c:pt') : []) out[Number(attr(cx, pt, 'idx') ?? 0)] = unesc(inner(cx, find(pt, 'c:v')[0]!))
    return out
  }
  const sers = groups.flatMap((g) => kids(g, 'c:ser'))
  const name = (tx: Node | undefined) => pts(tx)[0] ?? (tx && kids(tx, 'c:v')[0] ? unesc(inner(cx, kids(tx, 'c:v')[0]!)) : undefined)
  const series = sers.map((s, i) => ({ name: name(kids(s, 'c:tx')[0]) ?? `계열${i + 1}`, values: pts(kids(s, 'c:val')[0]) }))
  const cats = pts(kids(sers[0] ?? plot!, 'c:cat')[0])
  return { kinds, series, cats, groups, sers }
}
function kindName(cx: string, g: Node): string {
  const dir = attr(cx, kids(g, 'c:barDir')[0] ?? g, 'val')
  if (g.name.startsWith('c:bar')) return dir === 'bar' ? '가로 막대형' : '세로 막대형'
  if (g.name.startsWith('c:line')) return '꺾은선형'
  if (g.name.startsWith('c:pie') || g.name.startsWith('c:doughnut')) return '원형'
  if (g.name.startsWith('c:area')) return '영역형'
  return '차트'
}

/** DOCX를 마크다운으로 읽는다. 표는 마크다운 표, 레이아웃 표는 칸 안의 문단으로 풀고, 차트는 "**차트 (모양)**" + 데이터 표(행이 항목)로 쓴다 */
export async function readDocx(data: Uint8Array): Promise<string> {
  const d = await load(data)
  return read(d.xml, d.charts, d.chartXml).blocks.map((b) => b.md).join('\n\n')
}

/**
 * 양식: 쪽(명시적 쪽 나눔), 쪽 크기, 머리글·바닥글, 블록마다 쪽·칸 너비·차트 크기.
 * ponytail: 쪽은 쪽 나눔만 센다. 글이 넘쳐 생기는 쪽은 Word가 그려야 알아서, 넣은 것이 칸을 넘는지로 대신 본다
 */
export async function readDocxForm(data: Uint8Array): Promise<ReportForm> {
  const d = await load(data)
  const { xml, blocks } = read(d.xml, d.charts, d.chartXml)
  const num = (re: RegExp, from: string) => Number(re.exec(from)?.[1] ?? 0)
  const sect = /<w:sectPr\b[\s\S]*?<\/w:sectPr>/.exec(xml.slice(xml.lastIndexOf('<w:sectPr')))?.[0] ?? ''
  const pgSz = /<w:pgSz\b[^>]*>/.exec(sect)?.[0] ?? ''
  const pgMar = /<w:pgMar\b[^>]*>/.exec(sect)?.[0] ?? ''
  const page = { w: num(/w:w="(\d+)"/, pgSz), h: num(/w:h="(\d+)"/, pgSz), landscape: /landscape/.test(pgSz) }
  const body = page.w - num(/w:left="(\d+)"/, pgMar) - num(/w:right="(\d+)"/, pgMar)
  const breaks = [...xml.matchAll(/<w:br\b[^>]*w:type="page"[^>]*>|<w:pageBreakBefore\b(?![^>]*w:val="(?:0|false)")[^>]*>/g)].map((m) => m.index)
  const pageAt = (at: number) => 1 + breaks.filter((b) => b < at).length
  const root = parseXml(xml)
  const cells = root.flatMap((n) => find(n, 'w:tc'))
  const widthAt = (at: number) => {
    const tc = cells.filter((c) => c.start <= at && at < c.end).sort((a, b) => a.end - a.start - (b.end - b.start))[0]
    const w = tc && find(tc, 'w:tcW')[0]
    return w ? Number(attr(xml, w, 'w:w') ?? body) : body
  }
  const slots: FormSlot[] = blocks.flatMap((b, i): FormSlot[] => {
    if (b.where.kind === 'caption') return []
    const at = b.where.node.start
    const kind = b.where.kind === 'p' ? (b.where.heading ? 'heading' : 'text') : b.where.kind
    const ext = b.where.kind === 'chart' ? /<wp:extent\b[^>]*cx="(\d+)"[^>]*cy="(\d+)"/.exec(outer(xml, b.where.node)) : null
    return [{ location: `b${i}`, kind, page: pageAt(at), width: widthAt(at), ...(ext ? { size: { cx: Number(ext[1]), cy: Number(ext[2]) } } : {}), md: b.md }]
  })
  const texts = async (re: RegExp) =>
    Promise.all(
      Object.keys(d.zip.files)
        .filter((f) => re.test(f))
        .sort()
        .map(async (f) => [...(await d.zip.file(f)!.async('string')).matchAll(/<w:t\b[^>]*>([^<]*)<\/w:t>/g)].map((m) => unesc(m[1]!)).join('')),
    ).then((xs) => xs.filter((x) => x.trim()))
  return { unit: '쪽', pages: breaks.length + 1, page, header: await texts(/^word\/header\d*\.xml$/), footer: await texts(/^word\/footer\d*\.xml$/), slots }
}

// ---------- 쓰기 ----------

interface Splice {
  at: number
  end: number
  text: string
}

/** 문단 글을 before → after 로. 앞뒤 같은 글자는 두고 바뀐 가운데만 그 자리의 런에서 바꾼다(굵게·색 같은 양식을 지킨다) */
function setText(xml: string, p: Node, after: string, out: Splice[]) {
  const ps = pieces(xml, p)
  const raw = ps.map((x) => x.text).join('')
  const lead = raw.length - raw.trimStart().length
  const before = raw.trim()
  if (before === after) return
  const ts = ps.filter((x) => x.t)
  if (!ts.length) {
    const r = find(p, 'w:r')[0]
    const rPr = r ? (find(r, 'w:rPr')[0] ? outer(xml, find(r, 'w:rPr')[0]!) : '') : ''
    out.push({ at: p.close, end: p.close, text: `<w:r>${rPr}<w:t xml:space="preserve">${esc(after)}</w:t></w:r>` })
    return
  }
  let i = 0
  while (i < before.length && i < after.length && before[i] === after[i]) i++
  let j = 0
  while (j < before.length - i && j < after.length - i && before[before.length - 1 - j] === after[after.length - 1 - j]) j++
  // raw 안의 바뀐 범위 [from, to)와 들어갈 글
  const [from, to, middle] = [lead + i, lead + before.length - j, after.slice(i, after.length - j)]
  const spans = ps.map((x, k) => ({ x, k, a: 0, b: 0 }))
  spans.reduce((pos, sp) => ((sp.a = pos), (sp.b = pos + sp.x.text.length), sp.b), 0)
  // 탭·줄바꿈이 바뀌는 범위 안에 있으면 첫 글 조각에 통째로 쓴다
  const host = spans.find((sp) => sp.x.t && sp.a <= from && from < sp.b) ?? [...spans].reverse().find((sp) => sp.x.t && sp.b === from) ?? spans.find((sp) => sp.x.t && sp.a >= from)
  if (!host || spans.some((sp) => !sp.x.t && sp.a < to && sp.b > from)) {
    ts.forEach((x, k) => out.push({ at: x.t!.open, end: x.t!.close, text: k === 0 ? esc(after) : '' }))
    preserve(xml, ts[0]!.t!, out)
    return
  }
  for (const sp of spans) {
    if (!sp.x.t) continue
    const cut = (t: string) => t.slice(0, Math.max(0, Math.min(t.length, from - sp.a))) + t.slice(Math.max(0, Math.min(t.length, to - sp.a)))
    let t = sp.b <= from || sp.a >= to ? sp.x.text : cut(sp.x.text)
    if (sp === host) {
      const at = Math.max(0, Math.min(from - sp.a, sp.x.text.length))
      t = t.slice(0, at) + middle + t.slice(at)
    }
    if (t !== sp.x.text) {
      out.push({ at: sp.x.t.open, end: sp.x.t.close, text: esc(t) })
      preserve(xml, sp.x.t, out)
    }
  }
}
function preserve(xml: string, t: Node, out: Splice[]) {
  if (!/xml:space=/.test(xml.slice(t.start, t.open))) out.push({ at: t.start + 4, end: t.start + 4, text: ' xml:space="preserve"' })
}

function setCell(xml: string, tc: Node, after: string, out: Splice[]) {
  const ps = kids(tc, 'w:p')
  const parts = after.split('<br>')
  ps.forEach((p, k) => {
    if (k < parts.length - 1 || (k === parts.length - 1 && k === ps.length - 1)) setText(xml, p, parts[k]!, out)
    else if (k === parts.length - 1) setText(xml, p, parts.slice(k).join(' '), out)
    else out.push({ at: p.start, end: p.end, text: '' })
  })
}

/** 차트 칸을 고친다. 행 ri(2부터)는 항목 번호 ri-2, 열 0은 항목 이름, 열 c는 c번째 계열 값 */
function patchChart(cx: string, cells: { r: number; c: number; after: string }[]): string {
  const d = chartData(cx)
  const out: Splice[] = []
  const setPt = (cache: Node | undefined, idx: number, value: string) => {
    if (!cache) return
    const pt = find(cache, 'c:pt').find((p) => Number(attr(cx, p, 'idx')) === idx)
    if (pt) {
      if (value === '') out.push({ at: pt.start, end: pt.end, text: '' })
      else out.push({ at: find(pt, 'c:v')[0]!.open, end: find(pt, 'c:v')[0]!.close, text: esc(value) })
    } else if (value !== '') {
      // 순서를 지켜 넣는다
      const later = find(cache, 'c:pt').find((p) => Number(attr(cx, p, 'idx')) > idx)
      const at = later ? later.start : cache.close
      out.push({ at, end: at, text: `<c:pt idx="${idx}"><c:v>${esc(value)}</c:v></c:pt>` })
    }
  }
  const cacheOf = (n: Node | undefined) => (n ? (find(n, 'c:strCache')[0] ?? find(n, 'c:numCache')[0] ?? find(n, 'c:strLit')[0] ?? find(n, 'c:numLit')[0]) : undefined)
  for (const { r, c, after } of cells) {
    const idx = r - 2
    if (idx < 0) continue
    if (c === 0) for (const s of d.sers) setPt(cacheOf(kids(s, 'c:cat')[0]), idx, after)
    else {
      const s = d.sers[c - 1]
      const n = after.replace(/,/g, '').replace(/^\((.*)\)$/, '-$1').replace(/−/g, '-')
      // 보이는 모양(소수 자리)은 차트의 숫자 형식이 정한다. 캐시에는 쓴 숫자를 그대로 둔다
      if (s) setPt(cacheOf(kids(s, 'c:val')[0]), idx, after === '' || Number.isNaN(Number(n)) ? '' : n)
    }
  }
  return apply(cx, out)
}

function apply(xml: string, splices: Splice[]): string {
  // 뒤에서부터 고친다. 같은 자리에 넣는 것은 들어온 순서를 지킨다
  const sorted = splices.map((s, k) => ({ ...s, k })).sort((a, b) => b.at - a.at || b.end - a.end || b.k - a.k)
  let s = xml
  for (const x of sorted) s = s.slice(0, x.at) + x.text + s.slice(x.end)
  return s
}

export interface DocxPatch {
  data: Uint8Array
  /** 반영하지 못한 수정 줄 (위치: 이유) */
  skipped: string[]
}

/** 수정 줄을 원본 DOCX에 반영한다. 위치는 readDocx 마크다운의 블록 번호다. rename은 머리글·바닥글 글(지난 기간 이름)을 바꾼다 */
export async function patchDocxBytes(data: Uint8Array, lines: ChangeLine[], rename?: (text: string) => string): Promise<DocxPatch> {
  const d = await load(data)
  const { xml, blocks } = read(d.xml, d.charts, d.chartXml)
  const out: Splice[] = []
  const skipped: string[] = []
  const chartCells = new Map<string, { r: number; c: number; after: string }[]>()
  const inserts = new Map<number, string[]>()
  const added = new Map<string, number>() // 표 행에 덧붙인 칸 수

  for (const l of lines) {
    const m = /^b(\d+)(?::l(\d+)|:r(\d+):c(\d+)|(\+.*))?$/.exec(l.location)
    const b = m && blocks[Number(m[1])]
    if (!m || !b) {
      skipped.push(`${l.location}: 위치를 모름`)
      continue
    }
    const n = Number(m[1])
    if (m[5]) {
      // 넣을 글 하나에 문단·표·그래프가 빈 줄로 이어 올 수 있다. 블록마다 나눠 만든다
      inserts.set(n, [...(inserts.get(n) ?? []), ...l.after.split(/\n{2,}/).filter((t) => t.trim())])
      continue
    }
    const w = b.where
    if (m[3] !== undefined) {
      const [r, c] = [Number(m[3]), Number(m[4])]
      if (w.kind === 'chart') (chartCells.get(w.part) ?? chartCells.set(w.part, []).get(w.part)!).push({ r, c, after: l.after })
      else if (w.kind === 'table') {
        const row = w.rows[r === 0 ? 0 : r - 1]
        if (!row) skipped.push(`${l.location}: 표에 그 행이 없음`)
        else if (row[c]) setCell(xml, row[c]!, l.after, out)
        else {
          // 4분기 연간 열처럼 표 끝에 붙는 칸: 행의 마지막 칸을 본떠 붙인다
          const last = row.at(-1)!
          const key = `${n}:${r}`
          added.set(key, (added.get(key) ?? 0) + 1)
          const cell = outer(xml, last)
          const rPr = /<w:rPr>[\s\S]*?<\/w:rPr>/.exec(cell.slice(cell.indexOf('<w:r')))?.[0] ?? ''
          const clone = cell.replace(/<w:r\b[^>]*>[\s\S]*?<\/w:r>/g, '').replace('</w:p>', `<w:r>${rPr}<w:t xml:space="preserve">${esc(l.after)}</w:t></w:r></w:p>`)
          out.push({ at: last.end, end: last.end, text: clone })
          if (r === 0) {
            const grid = find(w.node, 'w:gridCol').at(-1)
            if (grid) out.push({ at: grid.end, end: grid.end, text: outer(xml, grid) })
          }
        }
      } else skipped.push(`${l.location}: 표가 아님`)
      continue
    }
    if (w.kind !== 'p') {
      skipped.push(`${l.location}: 글 블록이 아님`)
      continue
    }
    const after = l.after.replace(/^#+\s+/, '')
    // 지운 줄은 문단째 뺀다. 칸의 하나뿐인 문단이면 글만 비운다
    if (after === '') {
      const cellOnly = isOnlyParaInCell(xml, w.node)
      if (cellOnly) setText(xml, w.node, '', out)
      else out.push({ at: w.node.start, end: w.node.end, text: '' })
    } else setText(xml, w.node, after, out)
  }

  // 새 문단·표·차트
  let chartNo = Math.max(0, ...[...d.charts.values()].map((p) => Number(/chart(\d+)\.xml$/.exec(p)?.[1] ?? 0)))
  let docPr = Math.max(0, ...[...xml.matchAll(/<wp:docPr\b[^>]*\bid="(\d+)"/g)].map((m) => Number(m[1])))
  const newCharts: { part: string; id: string; xml: string }[] = []
  for (const [n, contents] of inserts) {
    const w = blocks[n]!.where
    const anchor = w.node
    const inCell = isInCell(xml, anchor)
    const parts = contents.map((c) => {
      if (c.startsWith('```chart')) {
        const spec = JSON.parse(c.replace(/^```chart\n/, '').replace(/\n```$/, '')) as ChartSpecLike
        const made = makeChart(xml, d.chartXml, spec, ++chartNo, ++docPr)
        if (!made) {
          skipped.push(`b${n}+: 그래프를 만들 본보기가 없음`)
          return ''
        }
        newCharts.push(made.part)
        return made.paragraph
      }
      if (c.startsWith('|')) return makeTable(xml, blocks, c) + (inCell ? '<w:p/>' : '')
      return c.split('\n').filter((t) => t.trim()).map((t) => makePara(xml, blocks, w, t)).join('')
    })
    out.push({ at: anchor.end, end: anchor.end, text: parts.join('') })
  }

  // 원본처럼 zip에 폴더 항목(word/ 등)을 만들지 않는다
  const put = (part: string, text: string) => d.zip.file(part, text, { createFolders: false })
  put('word/document.xml', apply(xml, out))
  for (const [part, cells] of chartCells) put(part, patchChart(d.chartXml.get(part)!, cells))
  if (newCharts.length) {
    let rels = d.rels
    let types = (await d.zip.file('[Content_Types].xml')!.async('string')) ?? ''
    for (const c of newCharts) {
      put(c.part, c.xml)
      rels = rels.replace('</Relationships>', `<Relationship Id="${c.id}" Type="${CHART_REL}" Target="${c.part.replace(/^word\//, '')}"/></Relationships>`)
      types = types.replace('</Types>', `<Override PartName="/${c.part}" ContentType="${CHART_TYPE}"/></Types>`)
    }
    put('word/_rels/document.xml.rels', rels)
    put('[Content_Types].xml', types)
  }
  // 머리글·바닥글은 본문 블록이 아니라 수정 줄이 없다. 글 조각마다 기간 이름만 바꾼다
  for (const part of rename ? Object.keys(d.zip.files).filter((f) => /^word\/(header|footer)\d*\.xml$/.test(f)) : []) {
    const x = await d.zip.file(part)!.async('string')
    put(part, x.replace(/(<w:t\b[^>]*>)([^<]*)(<\/w:t>)/g, (_, a: string, t: string, b: string) => a + esc(rename!(unesc(t))) + b))
  }
  return { data: await d.zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }), skipped }
}

/** 문단이 표 칸 안에 있나 */
function isInCell(xml: string, n: Node): boolean {
  const before = xml.lastIndexOf('<w:tc>', n.start)
  const before2 = xml.lastIndexOf('<w:tc ', n.start)
  const open = Math.max(before, before2)
  return open >= 0 && xml.indexOf('</w:tc>', open) > n.start
}
function isOnlyParaInCell(xml: string, p: Node): boolean {
  if (!isInCell(xml, p)) return false
  const open = Math.max(xml.lastIndexOf('<w:tc>', p.start), xml.lastIndexOf('<w:tc ', p.start))
  const cell = xml.slice(open, xml.indexOf('</w:tc>', p.start))
  return (cell.match(/<w:p[ >]/g) ?? []).length === 1
}

/** 새 문단: 같은 글머리표로 시작하는 문단이 보고서에 있으면 그 양식을, 없으면 앞 문단의 양식을 따른다 */
function makePara(xml: string, blocks: Read['blocks'], anchor: Where, text: string): string {
  const mark = /^([-▪•·○■◦])\s/.exec(text)?.[1]
  const like =
    (mark && blocks.find((b) => b.where.kind === 'p' && b.md.startsWith(mark))?.where) ||
    (anchor.kind === 'p' && !anchor.heading ? anchor : blocks.find((b) => b.where.kind === 'p' && !b.where.heading && b.md.length > 20)?.where)
  const p = like && like.kind === 'p' ? like.node : undefined
  const pPr = p ? (kids(p, 'w:pPr')[0] ? outer(xml, kids(p, 'w:pPr')[0]!) : '') : ''
  const run = p ? find(p, 'w:r').find((r) => find(r, 'w:t').length) : undefined
  const rPr = run && kids(run, 'w:rPr')[0] ? outer(xml, kids(run, 'w:rPr')[0]!) : ''
  return `<w:p>${pPr}<w:r>${rPr}<w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`
}

/** 새 표: 보고서의 첫 숫자 표 양식(표 속성, 머리·본문 칸 글자 모양)을 따른다 */
function makeTable(xml: string, blocks: Read['blocks'], md: string): string {
  const rows = md.split('\n').filter((r) => !/^\|[\s:|-]+\|$/.test(r.trim())).map((r) => r.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()))
  const tpl = blocks.find((b) => b.where.kind === 'table')?.where as Extract<Where, { kind: 'table' }> | undefined
  const tblPr = tpl && kids(tpl.node, 'w:tblPr')[0] ? outer(xml, kids(tpl.node, 'w:tblPr')[0]!) : '<w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders><w:top w:val="single" w:sz="4"/><w:bottom w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/></w:tblBorders></w:tblPr>'
  const total = tpl ? find(tpl.node, 'w:gridCol').reduce((s, g) => s + Number(attr(xml, g, 'w:w') ?? 0), 0) || 9000 : 9000
  const width = Math.max(...rows.map((r) => r.length))
  const colW = Math.floor(total / width)
  const look = (ri: number) => {
    const tc = tpl?.rows[Math.min(ri, tpl.rows.length - 1)]?.[1] ?? tpl?.rows[0]?.[0]
    const p = tc ? kids(tc, 'w:p')[0] : undefined
    const run = p ? find(p, 'w:r').find((r) => find(r, 'w:t').length) : undefined
    return {
      tcPr: tc && kids(tc, 'w:tcPr')[0] ? outer(xml, kids(tc, 'w:tcPr')[0]!).replace(/<w:tcW\b[^>]*\/>/, `<w:tcW w:w="${colW}" w:type="dxa"/>`).replace(/<w:gridSpan\b[^>]*\/>|<w:vMerge\b[^>]*\/>/g, '') : `<w:tcPr><w:tcW w:w="${colW}" w:type="dxa"/></w:tcPr>`,
      pPr: p && kids(p, 'w:pPr')[0] ? outer(xml, kids(p, 'w:pPr')[0]!) : '',
      rPr: run && kids(run, 'w:rPr')[0] ? outer(xml, kids(run, 'w:rPr')[0]!) : '',
    }
  }
  const tr = (r: string[], ri: number) => {
    const s = look(ri === 0 ? 0 : 1)
    return `<w:tr>${Array.from({ length: width }, (_, c) => `<w:tc>${s.tcPr}<w:p>${s.pPr}<w:r>${s.rPr}<w:t xml:space="preserve">${esc(r[c] ?? '')}</w:t></w:r></w:p></w:tc>`).join('')}</w:tr>`
  }
  return `<w:tbl>${tblPr}<w:tblGrid>${`<w:gridCol w:w="${colW}"/>`.repeat(width)}</w:tblGrid>${rows.map(tr).join('')}</w:tbl>`
}

interface ChartSpecLike {
  kind: string
  title: string
  series: { name: string; unit?: string; points: { label: string; value: number }[] }[]
}

/** 새 차트: 보고서의 같은 모양 차트(막대 하나만 있거나 꺾은선 하나만 있는 차트)를 본떠 계열만 바꾼다. 그림 크기도 그 차트를 따른다 */
function makeChart(xml: string, chartXml: Map<string, string>, spec: ChartSpecLike, no: number, docPr: number) {
  const want = /line/.test(spec.kind) ? 'c:lineChart' : 'c:barChart'
  const pick = [...chartXml.entries()].map(([part, cx]) => ({ part, cx, d: chartData(cx) })).sort((a, b) => Number(b.d.groups.length === 1 && b.d.groups[0]!.name === want) - Number(a.d.groups.length === 1 && a.d.groups[0]!.name === want))[0]
  // ponytail: 본보기 차트가 없는 보고서는 그래프를 넣지 않는다(건너뜀으로 알린다). 필요하면 최소 차트 XML 생성기를 둔다
  if (!pick || !pick.d.groups.length) return undefined
  const { cx, d } = pick
  const group = d.groups.find((g) => g.name === want) ?? d.groups[0]!
  const tpls = kids(group, 'c:ser')
  const cats = spec.series[0]?.points.map((p) => p.label) ?? []
  const sers = spec.series.map((s, i) => {
    const t = outer(cx, tpls[Math.min(i, tpls.length - 1)]!)
    const lit = (tag: 'c:cat' | 'c:val') =>
      tag === 'c:cat'
        ? `<c:cat><c:strLit><c:ptCount val="${cats.length}"/>${cats.map((c, k) => `<c:pt idx="${k}"><c:v>${esc(c)}</c:v></c:pt>`).join('')}</c:strLit></c:cat>`
        : `<c:val><c:numLit><c:formatCode>General</c:formatCode><c:ptCount val="${s.points.length}"/>${s.points.map((p, k) => `<c:pt idx="${k}"><c:v>${p.value}</c:v></c:pt>`).join('')}</c:numLit></c:val>`
    return t
      .replace(/<c:idx val="\d+"\/>/, `<c:idx val="${i}"/>`)
      .replace(/<c:order val="\d+"\/>/, `<c:order val="${i}"/>`)
      .replace(/<c:tx>[\s\S]*?<\/c:tx>/, `<c:tx><c:v>${esc(s.name)}</c:v></c:tx>`)
      .replace(/<c:cat>[\s\S]*?<\/c:cat>/, lit('c:cat'))
      .replace(/<c:val>[\s\S]*?<\/c:val>/, lit('c:val'))
  })
  // 그 모양 묶음만 남기고(혼합 차트의 다른 묶음과 그 축은 뺀다), 계열을 바꾼다. 내장 엑셀 연결은 뗀다(값은 캐시에만 있다)
  const plot = parseXml(cx).flatMap((n) => find(n, 'c:plotArea'))[0]!
  const axIds = new Set(kids(group, 'c:axId').map((a) => attr(cx, a, 'val')))
  const drop: Splice[] = plot.children
    .filter((c) => (/Chart$/.test(c.name) && c.start !== group.start) || (/Ax$/.test(c.name) && !axIds.has(attr(cx, kids(c, 'c:axId')[0] ?? c, 'val'))))
    .map((c) => ({ at: c.start, end: c.end, text: '' }))
  const first = tpls[0]!
  const last = tpls.at(-1)!
  drop.push({ at: first.start, end: last.end, text: sers.join('') })
  const chart = apply(cx, drop).replace(/<c:externalData\b[^>]*\/>|<c:externalData\b[\s\S]*?<\/c:externalData>/g, '')
  // 그림 자리: 본보기 차트의 그림을 본떠 차트 번호와 그림 번호만 바꾼다
  const rid = [...xml.matchAll(/<c:chart\b[^>]*r:id="([^"]+)"/g)].map((m) => m[1])
  const draw = /<w:drawing>[\s\S]*?<\/w:drawing>/.exec(xml)?.[0]
  if (!draw || !rid.length) return undefined
  const id = `rIdDd${no}`
  const drawing = draw.replace(/r:id="[^"]+"/, `r:id="${id}"`).replace(/<wp:docPr\b[^>]*\/>/, `<wp:docPr id="${docPr}" name="차트 ${docPr}"/>`)
  const holder = xml.lastIndexOf('<w:p', xml.indexOf(draw))
  const pPr = /^<w:p\b[^>]*>(<w:pPr>[\s\S]*?<\/w:pPr>)?/.exec(xml.slice(holder))?.[1] ?? ''
  return { part: { part: `word/charts/chart${no}.xml`, id, xml: chart }, paragraph: `<w:p>${pPr}<w:r>${drawing}</w:r></w:p>` }
}

