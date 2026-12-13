// 실행기(run-report)의 deps를 core 코드 규칙으로 채운다. LLM 네 곳을 끈 경로다 (기획서 v0.2 7절 "API 키가 없으면 네 곳을 끄고 돈다").
// 항목 맞추기는 config 이름 짝만, 해석은 코드 해석만, 원인·전망은 직접 쓰기만, 문장은 템플릿 그대로.
// 파일 읽기와 문서 고치기(kordoc)는 인자로 받는다. agent는 adapters를 직접 import하지 않는다 (CONVENTIONS 4절).
import { calculate, type CalcResult } from '../core/calculate.ts'
import { checkInterpretations, checkPolish, type InterpretationCandidate } from '../core/check-llm.ts'
import { checkPlan, codePlan, type PlanContext } from '../core/edit-plan.ts'
import { checkSources, numberParagraphs, type SourceCandidate } from '../core/find-sources.ts'
import { findPatterns, numberNames, type Thresholds } from '../core/find-patterns.ts'
import { interpret, type InterpretInput } from '../core/interpret.ts'
import { matchItems, reportItemsFromMarkdown, verifyPairs, type ItemPair } from '../core/match-items.ts'
import { splitCardId } from '../core/find-patterns.ts'
import { reportStyle, type ReportStyle } from '../core/report-style.ts'
import { applyLines, blocks, bulletLines, isTable, renamePeriod, dateLines, DATE_BASIS, periodIndex, periodsOf, chartLines, compareReports, figureLines, isLineBlock, mentionedItems, paragraphLine, proseLines, staleValues, tableLines } from '../core/report-lines.ts'
import { reviewNumbers } from '../core/review.ts'
import { reportUnit, scaleInput } from '../core/units.ts'
import { VIEW_TAG, viewMarkdown, viewOptions } from '../core/view-options.ts'
import { wordings } from '../core/wordings.ts'
import type { Card, EditPlan } from '../shared/choices'
import type { ChangeLine } from '../shared/changes'
import type { SourceRef } from '../shared/sources'
import type { Deps } from './run-report.ts'

export interface CodeDepsInput {
  /** 1단계 읽기: 수치 파일(셀 주소 붙은 값)과 지난 보고서 마크다운(kordoc parse) */
  read(): Promise<{ numbers: InterpretInput; report: string; memo?: string }>
  aliases: string[][]
  /**
   * 원인·전망 후보를 내는 곳 (LLM 어댑터). 번호 붙인 문단(지난 보고서·메모)을 받아 카드마다 후보를 낸다.
   * 없으면 후보 없이 사용자가 직접 쓰거나 비운다. 낸 후보는 checkSources 로 거른다
   */
  proposeSources?(cards: Card[], paragraphs: SourceRef[]): Promise<Record<string, SourceCandidate[]>>
  /** 이름 짝을 못 찾은 보고서 항목의 짝 후보 (LLM). 두 이름이 원문에 있는 것만 verifyPairs 로 받는다 */
  proposePairs?(numberItems: string[], reportItems: string[]): Promise<{ numbers: string; report: string }[]>
  /** 카드마다 해석 후보 (LLM). 계산 결과 ID를 근거로 대야 하고, checkInterpretations 로 거른 것만 "AI 후보"로 붙는다 */
  proposeInterpretations?(cards: Card[], calc: CalcResult[]): Promise<Record<string, InterpretationCandidate[]>>
  /** 편집장 (LLM): 다룰 이야기, 묶음, 순서, 사용자에게 요청할 것. checkPlan 으로 카드에 맞춘다. 없거나 빈 답이면 codePlan */
  proposePlan?(cards: Card[], context: PlanContext): Promise<EditPlan>
  /** 고른 문장들을 지난 문단 말투로 한 문단에 잇는다 (LLM). checkPolish 에 걸리면 이은 그대로 쓴다 */
  polish?(chosen: string[], lastParagraph: string): Promise<string>
  /** 거른 후보를 기록한다 (화면에는 보이지 않음) */
  onDropped?(cardId: string, dropped: { label: string; reason: string }[]): void
  thresholds: Thresholds
  ask: Deps<Loaded, Matched, Calc>['ask']
  /** 8단계: 고친 마크다운을 사본에 반영하고 결과 파일 경로를 돌려준다 (HWPX는 kordoc patch, DOCX는 수정 줄을 제자리에) */
  patch(markdown: string, lines: ChangeLine[]): Promise<string>
  /** 9단계: 결과 파일을 다시 읽은 마크다운 */
  reread(output: string): Promise<string>
  /** 그래프·표를 보고서에 넣을 수 있는지. HWPX는 kordoc이 표는 넣지만 그래프는 못 넣으므로 'table' */
  views?: boolean | 'table'
}

export interface Loaded {
  rows: string[]
  numbers: InterpretInput
  report: string
  memo: string
}
export interface Matched {
  input: InterpretInput // 보고서 단위로 바꾼 값
  report: string
  pairs: ItemPair[]
  mentioned: string[]
  /** 수치 파일에만 있고 지난 보고서에 짝이 없는 항목. 다룰지 묻는다 */
  fresh: string[]
}
export interface Calc extends Matched {
  calc: CalcResult[]
  periods: string[]
}

export function codeDeps(i: CodeDepsInput): Deps<Loaded, Matched, Calc> {
  let report = ''
  let memo = ''
  let calc: Calc | undefined
  // 보고서 특징은 보고서 글이 같으면 한 번만 읽는다
  let style: { md: string; s: ReportStyle } | undefined
  const styleOf = (md: string) => (style?.md === md ? style.s : (style = { md, s: reportStyle(md) }).s)
  const nameOf = (item: string) => calc?.pairs.find((p) => p.numbers === item)?.report
  // 새 문단 자리(b{n}+항목)의 지난 분기 설명 줄(글머리표). 다듬기가 그 형식을 따르게 예시로 준다. 그 줄은 지워진다
  const lastLines = (location: string) => {
    const bi = Number(/^b(\d+)\+/.exec(location)?.[1] ?? NaN)
    const bs = blocks(report)
    return [bs[bi], bs[bi + 1]].find((b) => b !== undefined && isLineBlock(b)) ?? ''
  }
  // 지난 설명을 비운 글 칸. 이야기 문장과 이번 분기 사실 문장이 들어갈 자리다
  let slots: ChangeLine[] = []
  let slotsFor: Calc | undefined
  const taken = new Map<string, string>() // 카드 ID → 차지한 칸
  // 절: 가장 큰 제목 두 단계로 나눈다 (쪽 제목). 그 아래 작은 제목("### 광고")은 절을 나누지 않는다
  const sectionOf = (n: number) => {
    const bs = blocks(report)
    const levels = [...new Set(bs.flatMap((b) => /^(#+)\s/.exec(b)?.[1]!.length ?? []))].sort().slice(0, 2)
    return bs.slice(0, n + 1).findLastIndex((b) => levels.includes(/^(#+)\s/.exec(b)?.[1]!.length ?? 0))
  }
  const mentions = (l: ChangeLine, item: string) => (nameOf(item) ?? item) !== '' && l.before.includes(nameOf(item) ?? item)
  /**
   * 새 문단(b{n}+항목)으로 들어갈 이야기 문장을 비운 칸에 넣는다. 절은 그 항목이 처음 나오는 블록(글·표·차트)의 절, 없으면 새 문단 자리의 절이다.
   * 그 절에서 그 항목을 말하던 칸, 그 절의 칸 순서. 없으면 새 문단 그대로 둔다 (양식 검사가 잡는다)
   */
  const findSlot = (l: ChangeLine, cardId: string): ChangeLine | undefined => {
    const m = /^b(\d+)\+/.exec(l.location)
    if (!m) return undefined
    const item = splitCardId(cardId).item
    const used = new Set([...taken].filter(([id]) => id !== cardId).map(([, at]) => at))
    if (calc && slotsFor !== calc) codeTableLines(calc)
    const free = slots.filter((s) => !used.has(s.location))
    // 그 항목이 나오는 절(제목·글·표·차트) 차례로, 빈 칸이 남은 첫 절. 다 찼으면 칸이 있는 첫 절의 칸에 이어 쓴다 (새 블록을 만들지 않는다)
    const secOf = (s: ChangeLine) => sectionOf(Number(/^b(\d+)/.exec(s.location)![1]))
    // 그 항목이 나오는 절, 그다음 그 항목을 부분으로 가진 합계 항목(당기순이익 = 지배 + 비지배)이 나오는 절
    const totals = (calc?.input.breakdowns ?? []).filter((b) => b.parts.some((p) => p.item === item)).map((b) => b.total)
    const secs = [...new Set([item, ...totals].flatMap((x) => blocks(report).flatMap((b, k) => (b.includes(nameOf(x) ?? x) ? [sectionOf(k)] : []))))]
    // ponytail: 마지막으로 이름 끝 세 글자("…순이익")가 쪽 제목에 있는 절. 합계 관계가 수치 파일에 없을 때의 어림이다
    const tail = (nameOf(item) ?? item).replace(/\s|\([^)]*\)/g, '').slice(-3)
    blocks(report).forEach((b, k) => tail.length === 3 && b.startsWith('#') && b.replace(/\s/g, '').includes(tail) && secs.push(sectionOf(k)))
    if (!secs.length) secs.push(sectionOf(Number(m[1])))
    const pick = (xs: ChangeLine[]) => secs.map((sec) => xs.find((s) => secOf(s) === sec && mentions(s, item)) ?? xs.find((s) => secOf(s) === sec)).find(Boolean)
    return pick(free) ?? pick(slots)
  }
  const toSlot = (l: ChangeLine, cardId: string): ChangeLine => {
    const slot = findSlot(l, cardId)
    if (!slot) return l
    taken.set(cardId, slot.location)
    return { ...l, location: slot.location, before: slot.before }
  }
  /** 비운 칸을 그 칸이 말하던 항목의 사실 문장으로 채운다. 항목을 못 찾은 칸은 비워 두고 사람에게 묻는다 (run-report) */
  const fillSlots = (lines: ChangeLine[], c: Calc): ChangeLine[] => {
    const names = [...c.pairs].sort((a, b) => b.report.length - a.report.length)
    const cards = findPatterns({ ...c.input, mentioned: c.mentioned, fresh: c.fresh }, i.thresholds)
    const used = new Set<string>(taken.keys()) // 이야기로 이미 쓴 카드의 문장은 다시 쓰지 않는다
    return lines.map((l) => {
      if (!isSlot(l)) return l
      const p = names.find((x) => l.before.includes(x.report))
      for (const card of cards.filter((x) => p && splitCardId(x.id).item === p.numbers && !used.has(x.id))) {
        const w = wordings(card, c.calc, c.input.period, p!.report, styleOf(c.report))[0]
        if (!w) continue
        used.add(card.id)
        // 칸의 글머리표를 지킨다 ("- 영업이익은 …" 칸에는 "- 영업이익률은 …")
        const mark = /^\s*[-*▪•·]\s+/.exec(l.before)?.[0]
        return { ...l, after: mark && !/^\s*[-*▪•·]/.test(w.label) ? mark + w.label : w.label, basis: w.basis ?? [] }
      }
      return l
    })
  }
  const codeTableLines = (c: Calc): ChangeLine[] => {
    const bullets = bulletLines(c.report, c.calc, c.pairs, c.periods)
    const lines = [...tableLines(c.report, c.calc, c.pairs, c.periods), ...chartLines(c.report, c.calc, c.periods), ...figureLines(c.report, c.calc, c.pairs, c.periods), ...bullets.auto, ...bullets.cleared, ...proseLines(c.report, c.calc, c.pairs, c.periods), ...dateLines(c.report)]
    // 손대지 않은 블록의 지난 기간 이름("2024년 2분기")은 이번 기간으로 바꾼다. 기간 이름은 양식의 일부다
    const [from, to] = c.periods.slice(-2)
    const touched = new Set(lines.map((l) => l.location.replace(/:.*$/, '')))
    if (from && to) blocks(c.report).forEach((b, k) => {
      const after = touched.has(`b${k}`) || isTable(b) ? b : renamePeriod(b, from, to)
      if (after !== b) lines.push({ location: `b${k}`, before: b, after, basis: [], choiceIds: [] })
    })
    slots = lines.filter((l) => isSlot(l))
    slotsFor = c
    return fillSlots(lines, c)
  }
  return {
    async read() {
      const { numbers, report: md, memo: m = '' } = await i.read()
      report = md
      memo = m
      return { rows: numbers.items.map((s) => s.item), numbers, report: md, memo: m }
    },
    async match({ numbers, report: md }) {
      const unit = reportUnit(md)
      const input = unit ? scaleInput(numbers, unit) : numbers
      const names = numberNames(input)
      const m = matchItems(names, reportItemsFromMarkdown(md), i.aliases)
      let pairs = m.pairs
      const left = [...m.unmatched, ...m.ambiguous.map((a) => a.report)]
      if (i.proposePairs && left.length) {
        const free = names.filter((n) => !pairs.some((p) => p.numbers === n))
        const llm = verifyPairs(await i.proposePairs(free, left), free, md).filter((p) => left.includes(p.report))
        pairs = [...pairs, ...llm.filter((p, k) => llm.findIndex((q) => q.numbers === p.numbers || q.report === p.report) === k)]
      }
      const fresh = input.items.filter((s) => !s.extra && !pairs.some((p) => p.numbers === s.item)).map((s) => s.item)
      return { input, report: md, pairs, mentioned: mentionedItems(md, pairs), fresh }
    },
    calculate(m) {
      calc = { ...m, calc: calculate(m.input), periods: periodsOf(m.input.items) }
      return calc
    },
    findPatterns: (c) => findPatterns({ ...c.input, mentioned: c.mentioned, fresh: c.fresh }, i.thresholds),
    async interpret(cards, c) {
      const out = interpret(cards, c.input)
      if (!i.proposeInterpretations) return out
      const proposed = await i.proposeInterpretations(cards, c.calc)
      for (const card of cards) {
        const { options, dropped } = checkInterpretations(card.id, proposed[card.id] ?? [], c.calc)
        if (dropped.length) i.onDropped?.(card.id, dropped)
        out[card.id] = [...(out[card.id] ?? []), ...options]
      }
      return out
    },
    async findSources(cards) {
      if (!i.proposeSources) return {} // LLM이 없으면 원인·전망 후보는 없다. 사용자가 직접 쓰거나 비운다
      const paragraphs = [...numberParagraphs(report, 'lastReport'), ...numberParagraphs(memo, 'memo')]
      const proposed = await i.proposeSources(cards, paragraphs)
      return Object.fromEntries(
        Object.entries(proposed).map(([cardId, candidates]) => {
          const { cause, outlook, dropped } = checkSources(cardId, candidates, paragraphs)
          if (dropped.length) i.onDropped?.(cardId, dropped)
          return [cardId, { cause, outlook }]
        }),
      )
    },
    // LLM이 없으면 계획 없이 카드 순서대로 묻는다 (화면도 전과 같다)
    plan: i.proposePlan && (async (cards, c) => {
      const raw = await i.proposePlan!(cards, {
        items: c.input.items.filter((s) => !s.extra).map((s) => ({ item: s.item, value: s.periods.at(-1)?.value ?? 0, unit: s.unit })),
        breakdowns: (c.input.breakdowns ?? []).map((b) => `${b.total} = ${b.parts.map((p, k) => `${p.sign < 0 ? '- ' : k ? '+ ' : ''}${p.item}`).join(' ')}`),
        mentioned: c.mentioned,
        headings: blocks(report).filter((b) => b.startsWith('#')),
        memo,
      })
      if (!raw.stories.length) return codePlan(cards) // 부르다 실패하면 빈 답이다
      const { plan, dropped } = checkPlan(raw, cards, c.mentioned, c.fresh)
      if (dropped.length) i.onDropped?.('편집 계획', dropped)
      return plan
    }),
    // 사람이 데이터를 놓은 자리마다 그래프·표·문장만 중에서 고른다. 그래프·표를 고르면 그 자리 뒤에 새 블록이 생기고 양식 검사가 알린다.
    views: (cards, c) => viewOptions(i.views ? cards : [], c.input).filter((o) => i.views !== 'table' || !o.chart),
    // 고른 그래프·표는 그 항목 문장 바로 뒤(문장이 없으면 그 항목 문단 뒤)에 새 블록으로 넣는다
    viewLine(view, card, ids, at) {
      const after = viewMarkdown(view)
      if (!after) return null
      const base = at ?? paragraphLine(report, { card, wording: { written: '' }, interpretation: null, cause: null, outlook: null }, [], calc!.pairs).location
      const item = splitCardId(card.id).item
      return { location: `${/^b\d+/.exec(base)![0]}+${nameOf(item) ?? item}${VIEW_TAG}`, before: '', after, basis: [], choiceIds: ids }
    },
    wordings: (card, c) => wordings(card, c.calc, c.input.period, nameOf(card.id.slice(card.id.indexOf(':') + 1)), styleOf(c.report)),
    // 표 숫자·한 줄 수치·숫자만 있는 글머리표·지난 서술 문장은 숫자만 바꾸고, 바꿀 수 없는 지난 설명은 지운다. 사용자 선택 없이 들어간다
    // 비워야 하는 지난 설명 칸(slots)은 비워 두지 않고, 그 칸이 말하던 항목의 이번 분기 사실 문장(코드 문장, 숫자는 검수한다)으로 채운다
    tableLines: (c) => codeTableLines(c),
    // 칸 이름: 바로 위 제목 · 행 이름 · 열 이름. 민 머리·기간은 이번 줄의 새 이름을 쓴다
    // 데이터를 놓을 자리: 지난 설명을 비운 글 칸과 항목을 말하는 글(줄). 둘 다 없으면 절마다 마지막 글 뒤 (새 문단)
    slots() {
      if (calc && slotsFor !== calc) codeTableLines(calc)
      const bs = blocks(report)
      const title = (n: number) => bs[sectionOf(n)]?.replace(/^#+\s*/, '') ?? ''
      const names = (calc?.pairs ?? []).map((p) => p.report).filter(Boolean)
      const prose = (b: string) => !b.startsWith('#') && !isTable(b) && !b.startsWith('```')
      const said = bs.flatMap((b, k) =>
        !prose(b) ? [] : isLineBlock(b) ? b.split('\n').flatMap((l, j) => (names.some((n) => l.includes(n)) ? [{ location: `b${k}:l${j}`, label: title(k), before: l }] : [])) : names.some((n) => b.includes(n)) ? [{ location: `b${k}`, label: title(k), before: b }] : [],
      )
      const emptied = slots.map((l) => ({ location: l.location, label: title(Number(/^b(\d+)/.exec(l.location)![1])), before: l.before }))
      const at = (x: { location: string }) => /^b(\d+)(?::l(\d+))?/.exec(x.location)!.slice(1).map((n) => Number(n ?? 0))
      const all = [...emptied, ...said.filter((x) => !emptied.some((e) => e.location === x.location))].sort((a, b) => at(a)[0]! - at(b)[0]! || at(a)[1]! - at(b)[1]!)
      if (all.length) return all
      const last = new Map<number, number>()
      bs.forEach((b, k) => prose(b) && last.set(sectionOf(k), k))
      return [...last.values()].map((k) => ({ location: `b${k}+자리`, label: title(k), before: '' }))
    },
    slotItems(location) {
      const bs = blocks(report)
      const sec = sectionOf(Number(/^b(\d+)/.exec(location)?.[1] ?? 0))
      const end = bs.findIndex((_, k) => k > sec && sectionOf(k) !== sec)
      const text = bs.slice(sec, end < 0 ? bs.length : end).join('\n')
      return (calc?.pairs ?? []).filter((p) => text.includes(p.report)).map((p) => p.numbers)
    },
    cellName: (location, table) => {
      if (!/:r\d+:c\d+$/.test(location)) {
        const n = Number(/^b(\d+)/.exec(location)?.[1] ?? 0)
        const b = blocks(report)[n] ?? ''
        const kind = location.includes(':') || !isTable(b) ? '글 칸' : /^\*\*차트/.test(blocks(report)[n - 1] ?? '') ? '차트' : '표' // DOCX 차트는 "**차트 (모양)**" 다음 데이터 표
        return [blocks(report)[sectionOf(n)]?.replace(/^#+\s*/, ''), kind].filter(Boolean).join(' · ')
      }
      const { heading, row, col } = cellOf(report, location, table)
      return [heading, row, col].filter(Boolean).join(' · ')
    },
    addValues(m, values, table) {
      // 칸의 행 이름이 맞춘 항목이고 열 머리가 수치 파일 기간이면 그 항목의 그 기간 값으로 넣는다. 다시 계산하면 증감률 칸도 채워진다
      const items = m.input.items.map((s) => ({ ...s, periods: [...s.periods] }))
      const labels = periodsOf(items)
      const left: string[] = []
      for (const { location, value } of values) {
        const { row, col } = cellOf(m.report, location, table)
        const s = items.find((x) => x.item === m.pairs.find((p) => p.report === row)?.numbers)
        const label = labels[periodIndex(col, labels)]
        if (!s || !label || s.periods.some((p) => p.label === label)) {
          left.push(location)
          continue
        }
        s.periods.push({ label, value, sources: [{ file: 'lastReport', at: location, text: String(value) }] })
        s.periods.sort((a, b) => labels.indexOf(a.label) - labels.indexOf(b.label))
      }
      return { matched: { ...m, input: { ...m.input, items } }, left }
    },
    async compose(selection, ids, attempt) {
      const l = toSlot(paragraphLine(report, selection, ids, calc!.pairs), selection.card.id)
      const chosen = [selection.wording, selection.interpretation, selection.cause, selection.outlook].flatMap((p) => (p ? ['option' in p ? p.option.label : p.written] : []))
      // 다시 만들 때(검수에 걸린 뒤)는 다듬지 않는다. 한 문장이면 이을 것이 없다
      if (!i.polish || attempt > 1 || chosen.length < 2) return [l]
      const polished = (await i.polish(chosen, l.before || lastLines(l.location))).trim()
      const problems = checkPolish(polished, chosen)
      if (!polished || problems.length) {
        i.onDropped?.(selection.card.id, (problems.length ? problems : ['빈 문단']).map((reason) => ({ label: polished, reason })))
        return [l]
      }
      return [{ ...l, after: polished }]
    },
    review: (all) => {
      const lines = all.filter((l) => !l.location.endsWith(VIEW_TAG))
      return [...reviewNumbers(lines, calc!.calc), ...staleValues(report, lines, calc!.calc, calc!.periods.at(-2) ?? '', calc!.periods)]
    },
    patch: (lines) => i.patch(applyLines(report, lines), lines),
    // 다시 읽은 결과가 기대한 결과(지난 보고서 + 수정 목록)와 블록·표 칸까지 같은지 본다. 고르지 않은 곳이 바뀌어도 잡는다
    verify: async (output, lines) => compareReports(applyLines(report, lines), await i.reread(output)),
    ask: i.ask,
  }
}


/** 표 칸의 제목·행 이름·열 머리. 이번에 바꾸는 칸이면 바꾼 글을 본다 */
function cellOf(report: string, location: string, table: ChangeLine[]): { heading?: string; row: string; col: string } {
  const [, n, r, c] = /^b(\d+):r(\d+):c(\d+)$/.exec(location)!.map(Number)
  const bs = blocks(report)
  const rows = bs[n!]!.split('\n').map((row) => row.split('|').slice(1, -1).map((x) => x.trim()))
  const now = (rr: number, cc: number) => table.find((l) => l.location === `b${n}:r${rr}:c${cc}`)?.after ?? rows[rr]?.[cc] ?? ''
  return { heading: bs.slice(0, n).findLast((x) => x.startsWith('#'))?.replace(/^#+\s*/, ''), row: now(r!, 0), col: now(0, c!) }
}

/** 지난 설명을 비운 글 칸 (표 칸이 아니고, 지난 글이 있고, 이번 글이 빈 줄) */
const isSlot = (l: ChangeLine) => l.basis[0] !== DATE_BASIS && !/:r\d+:c\d+$/.test(l.location) && !/\+/.test(l.location) && l.before !== '' && l.after === ''
