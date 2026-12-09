// 실행기(run-report)의 deps를 core 코드 규칙으로 채운다. LLM 네 곳을 끈 경로다 (기획서 v0.2 7절 "API 키가 없으면 네 곳을 끄고 돈다").
// 항목 맞추기는 config 이름 짝만, 해석은 코드 해석만, 원인·전망은 직접 쓰기만, 문장은 템플릿 그대로.
// 파일 읽기와 문서 고치기(kordoc)는 인자로 받는다. agent는 adapters를 직접 import하지 않는다 (CONVENTIONS 4절).
import { calculate, type CalcResult } from '../core/calculate.ts'
import { checkSources, numberParagraphs, type SourceCandidate } from '../core/find-sources.ts'
import { findPatterns, numberNames, type Thresholds } from '../core/find-patterns.ts'
import { interpret, type InterpretInput } from '../core/interpret.ts'
import { matchItems, reportItemsFromMarkdown, type ItemPair } from '../core/match-items.ts'
import { applyLines, blocks, bulletLines, compareReports, figureLines, figureQuestions, mentionedItems, paragraphLine, staleValues, tableLines } from '../core/report-lines.ts'
import { reviewNumbers } from '../core/review.ts'
import { reportUnit, scaleInput } from '../core/units.ts'
import { wordings } from '../core/wordings.ts'
import type { Card } from '../shared/choices'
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
  /** 거른 후보를 기록한다 (화면에는 보이지 않음) */
  onDropped?(cardId: string, dropped: { label: string; reason: string }[]): void
  thresholds: Thresholds
  ask: Deps<Loaded, Matched, Calc>['ask']
  /** 8단계: 고친 마크다운을 사본에 반영하고 결과 파일 경로를 돌려준다 (HWPX는 kordoc patch) */
  patch(markdown: string): Promise<string>
  /** 9단계: 결과 파일을 다시 읽은 마크다운 */
  reread(output: string): Promise<string>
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
}
export interface Calc extends Matched {
  calc: CalcResult[]
  periods: string[]
}

export function codeDeps(i: CodeDepsInput): Deps<Loaded, Matched, Calc> {
  let report = ''
  let memo = ''
  let calc: Calc | undefined
  const nameOf = (item: string) => calc?.pairs.find((p) => p.numbers === item)?.report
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
      const pairs = matchItems(numberNames(input), reportItemsFromMarkdown(md), i.aliases).pairs
      return { input, report: md, pairs, mentioned: mentionedItems(md, pairs) }
    },
    calculate(m) {
      calc = { ...m, calc: calculate(m.input), periods: m.input.items[0]?.periods.map((p) => p.label) ?? [] }
      return calc
    },
    findPatterns: (c) => findPatterns({ ...c.input, mentioned: c.mentioned }, i.thresholds),
    interpret: async (cards, c) => interpret(cards, c.input),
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
    wordings: (card, c) => wordings(card, c.calc, c.input.period, nameOf(card.id.slice(card.id.indexOf(':') + 1))),
    // 표 숫자와 한 줄 수치는 사용자 선택 없이 들어간다 (틀은 지난 보고서 그대로, 숫자만 계산 결과)
    tableLines: (c) => [
      ...tableLines(c.report, c.calc, c.pairs, c.periods),
      ...figureLines(c.report, c.calc, c.pairs, c.periods),
      ...bulletLines(c.report, c.calc, c.pairs, c.periods).auto,
    ],
    // 설명 글머리표는 사용자가 고친다. 고쳐 쓴 숫자는 이번 기간 계산 결과나 메모에 있어야 한다
    oldLines(c) {
      const latest = c.periods.at(-1) ?? ''
      const basis = [...c.calc.filter((x) => x.period === latest || x.period.endsWith(`→${latest}`)).map((x) => x.id), ...(memo.trim() ? [memo] : [])]
      // 초안이 쓴 계산 결과(연간 증감률 등)도 근거로 둔다
      const asks = [...figureQuestions(c.report, c.calc, c.pairs, c.periods), ...bulletLines(c.report, c.calc, c.pairs, c.periods).ask]
      return asks.map((a) => ({ ...a, basis: [...new Set([...a.basis, ...basis])] }))
    },
    compose: async (selection, ids) => [paragraphLine(report, selection, ids, calc!.pairs)],
    review: (lines) => [...reviewNumbers(lines, calc!.calc), ...staleValues(report, lines, calc!.calc, calc!.periods.at(-2) ?? '', calc!.periods)],
    patch: (lines) => i.patch(applyLines(report, lines)),
    // 다시 읽은 결과가 기대한 결과(지난 보고서 + 수정 목록)와 블록·표 칸까지 같은지 본다. 고르지 않은 곳이 바뀌어도 잡는다
    verify: async (output, lines) => compareReports(applyLines(report, lines), await i.reread(output)),
    ask: i.ask,
  }
}

