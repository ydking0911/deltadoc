// IR 형식 합성 샘플(누리). 사람이 쓴 4분기 보고서(nuri-q4.expected.md)에 엔진이 얼마나 가까운지 본다.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { readCells } from '../../src/adapters/xlsx/read-cells'
import { calculate } from '../../src/core/calculate'
import { numberNames } from '../../src/core/find-patterns'
import { matchItems, reportItemsFromMarkdown } from '../../src/core/match-items'
import { readNumbers, type BreakdownRule } from '../../src/core/read-numbers'
import { applyLines, blocks, bulletLines, figureLines, paragraphLine, staleValues, tableLines } from '../../src/core/report-lines'
import type { Card } from '../../src/shared/choices'
import { reviewNumbers } from '../../src/core/review'
import { reportUnit, scaleInput } from '../../src/core/units'
import { aliases } from '../config'

const root = path.resolve(import.meta.dirname, '../..')
const read = (f: string) => readFileSync(path.join(root, f), 'utf8')
const rules = JSON.parse(read('config/breakdowns.json')).rules as BreakdownRule[]
const q3 = read('fixtures/hwpx/nuri-q3.source.md')
const expected = blocks(read('fixtures/hwpx/nuri-q4.expected.md'))
/** 표의 앞 n열만 (목표 보고서는 4분기라 연간 열이 더 있다) */
const firstCols = (table: string, n: number) => table.split('\n').map((r) => r.split('|').slice(1, n + 1).map((c) => c.trim()).join(' | '))

async function setup() {
  const [sheet] = await readCells(path.join(root, 'fixtures/numbers/nuri.xlsx'))
  const input = scaleInput(readNumbers(sheet!, rules).input, reportUnit(q3)!)
  const calc = calculate(input)
  const pairs = matchItems(numberNames(input), reportItemsFromMarkdown(q3), aliases).pairs
  const periods = input.items[0]!.periods.map((p) => p.label)
  return { calc, pairs, periods, lines: tableLines(q3, calc, pairs, periods) }
}

describe('누리 (IR 형식)', () => {
  it('실적 요약·영업비용 표: 연도 붙은 머리(3Q23·2Q24·3Q24)를 한 분기씩 밀고 YoY·QoQ 열을 채우고, 4분기라 연간 열(2023 | 2024 | YoY)을 붙여 목표 보고서와 같다', async () => {
    const { calc, lines } = await setup()
    const out = blocks(applyLines(q3, lines))
    for (const title of ['## 1. 실적 요약', '## 3. 영업비용']) {
      const table = (bs: string[]) => bs[bs.indexOf(title) + (title.startsWith('## 1') ? 2 : 1)]!
      expect(firstCols(table(out), 9)).toEqual(firstCols(table(expected), 9))
    }
    expect(reviewNumbers(lines, calc)).toEqual([])
  })

  it('제목("4분기 및 연간 실적", "2025년 1분기 전망")을 바꾸고, 주요 지표 표(행마다 단위)는 적힌 단위 그대로 채워 목표 보고서와 같다', async () => {
    const { calc, lines } = await setup()
    expect(lines.find((l) => l.location === 'b0')?.after).toBe(expected[0])
    expect(lines.find((l) => l.before === '## 6. 4분기 전망')?.after).toBe('## 6. 2025년 1분기 전망')
    const kpi = (bs: string[]) => bs.find((b) => b.startsWith('| 구분 | 단위'))!
    // 거래액은 십억원 그대로(보고서 단위 억원으로 바꾸지 않는다). QoQ 열은 "5%", "0.4%"라 1% 이상은 정수, 미만만 소수 한 자리
    expect(kpi(blocks(applyLines(q3, lines)))).toBe(kpi(expected))
    expect(reviewNumbers(lines, calc)).toEqual([])
  })

  it('한 줄 수치: YoY·QoQ, 흑자전환, 기간 이름, 매출 비중을 바꾸고 연간 "│ FY24 +10% YoY"를 덧붙여 목표 보고서와 같다', async () => {
    const { calc, pairs, periods } = await setup()
    const lines = figureLines(q3, calc, pairs, periods)
    const want = (start: string) => expected.find((b) => b.startsWith(start))!
    expect(lines.map((l) => l.after)).toEqual([
      want('총 매출'),
      want('4Q24 +6%'), // 커머스 부문 제목 아래
      want('4Q24 +17%'), // 서비스 부문 제목 아래
      want('영업이익 4Q24'),
      want('당기순이익 4Q24'),
    ])
    expect(lines[0]!.after).toBe('총 매출 +9% YoY, +11% QoQ │ FY24 +10% YoY. 4분기 매출 비중은 커머스 65.4%, 서비스 34.6%입니다.')
    expect(reviewNumbers(lines, calc)).toEqual([])
  })

  it('글머리표: 숫자만 있는 줄은 목표 보고서와 같게 바꾸고, 설명이 섞인 줄과 각주는 지운다', async () => {
    const { calc, pairs, periods } = await setup()
    const { auto, cleared } = bulletLines(q3, calc, pairs, periods)
    expect(auto.map((l) => l.after)).toEqual([expected.find((b) => b.startsWith('- 영업이익 '))!.split('\n')[0]])
    expect(reviewNumbers(auto, calc)).toEqual([])
    // 글머리표·각주 줄은 바꾸거나 지운다. 빠지는 줄이 없다
    const lineCount = blocks(q3).filter((b) => /^(- |\d+\) )/.test(b)).reduce((n, b) => n + b.split('\n').length, 0)
    expect(auto.length + cleared.length).toBe(lineCount)
    expect(cleared.every((l) => l.after === '' && l.choiceIds.length === 0)).toBe(true)
    expect(cleared.map((l) => l.before)).toContain('- (YoY) 온라인몰 +10%, 거래액 1조 3,300억원(+10%)으로 늘어난 영향. 광고 -4%, 내수 경기 둔화로 광고주 집행 축소')
  })

  it('제목·한 줄 수치가 없는 항목(온라인몰)의 카드 글은 그 항목을 말하던 글머리표 자리에 들어가 지운 줄을 대신한다', async () => {
    const { calc, pairs, periods } = await setup()
    const card = { id: 'qoq:온라인몰' } as Card
    const l = paragraphLine(q3, { card, wording: { written: '온라인몰은 늘었습니다.' }, interpretation: null, cause: null, outlook: null }, ['q1'], pairs)
    const at = Number(/^b(\d+)\+온라인몰$/.exec(l.location)![1])
    expect(blocks(q3)[at]).toMatch(/^- \(YoY\) 온라인몰/)
    const out = blocks(applyLines(q3, [...bulletLines(q3, calc, pairs, periods).cleared, l]))
    expect(out.some((b) => b.includes('가을 기획전'))).toBe(false)
    expect(out[out.indexOf('온라인몰은 늘었습니다.') - 1]).toMatch(/^4Q24|^3Q24/) // 부문 한 줄 수치 바로 뒤
  })

  it('표·한 줄 수치·글머리표를 고치고 설명 줄을 지우면 지난 값이 남지 않는다', async () => {
    const { calc, pairs, periods, lines } = await setup()
    const { auto, cleared } = bulletLines(q3, calc, pairs, periods)
    const all = [...lines, ...figureLines(q3, calc, pairs, periods), ...auto, ...cleared]
    const left = new Set(staleValues(q3, all, calc, periods.at(-2)!, periods).map((p) => blocks(q3)[Number(p.match(/^b(\d+)/)![1])]!.slice(0, 6)))
    expect([...left]).toEqual([])
    expect(lines.find((l) => l.before === '3분기 증감 분석')?.after).toBe('4분기 증감 분석')
  })
})
