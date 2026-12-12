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
import { applyLines, blocks, bulletLines, chartLines, compareReports, figureLines, isLineBlock, mentionedItems, paragraphLine, proseLines, staleValues, tableLines } from '../core/report-lines.ts'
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
  /** 그래프·표를 보고서에 넣을 수 있는지. HWPX는 kordoc이 넣지 못하므로 문장만 고른다 */
  views?: boolean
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
      calc = { ...m, calc: calculate(m.input), periods: m.input.items[0]?.periods.map((p) => p.label) ?? [] }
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
    views: (cards, c) => (i.views === false ? viewOptions([], c.input) : viewOptions(cards, c.input, styleOf(c.report))),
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
    tableLines: (c) => {
      const bullets = bulletLines(c.report, c.calc, c.pairs, c.periods)
      return [...tableLines(c.report, c.calc, c.pairs, c.periods), ...chartLines(c.report, c.calc, c.periods), ...figureLines(c.report, c.calc, c.pairs, c.periods), ...bullets.auto, ...bullets.cleared, ...proseLines(c.report, c.calc, c.pairs, c.periods)]
    },
    // 칸 이름: 바로 위 제목 · 행 이름 · 열 이름. 민 머리·기간은 이번 줄의 새 이름을 쓴다
    cellName: (location, table) => {
      const [, n, r, c] = /^b(\d+):r(\d+):c(\d+)$/.exec(location)!.map(Number)
      const bs = blocks(report)
      const rows = bs[n!]!.split('\n').map((row) => row.split('|').slice(1, -1).map((x) => x.trim()))
      const now = (rr: number, cc: number) => table.find((l) => l.location === `b${n}:r${rr}:c${cc}`)?.after ?? rows[rr]?.[cc] ?? ''
      const heading = bs.slice(0, n).findLast((x) => x.startsWith('#'))?.replace(/^#+\s*/, '')
      return [heading, now(r!, 0), now(0, c!)].filter(Boolean).join(' · ')
    },
    async compose(selection, ids, attempt) {
      const l = paragraphLine(report, selection, ids, calc!.pairs)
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

