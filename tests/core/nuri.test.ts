// IR 형식 합성 샘플(누리). 사람이 쓴 4분기 보고서(nuri-q4.expected.md)에 엔진이 얼마나 가까운지 본다.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { readCells } from '../../src/adapters/xlsx/read-cells'
import { calculate } from '../../src/core/calculate'
import { numberNames } from '../../src/core/find-patterns'
import { matchItems, reportItemsFromMarkdown } from '../../src/core/match-items'
import { readNumbers, type BreakdownRule } from '../../src/core/read-numbers'
import { applyLines, blocks, staleValues, tableLines } from '../../src/core/report-lines'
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
  it('실적 요약·영업비용 표: 연도 붙은 머리(3Q23·2Q24·3Q24)를 한 분기씩 밀고 YoY·QoQ 열을 채워 목표 보고서와 같다', async () => {
    const { calc, lines } = await setup()
    const out = blocks(applyLines(q3, lines))
    for (const title of ['## 1. 실적 요약', '## 3. 영업비용']) {
      const table = (bs: string[]) => bs[bs.indexOf(title) + (title.startsWith('## 1') ? 2 : 1)]!
      expect(firstCols(table(out), 6)).toEqual(firstCols(table(expected), 6))
    }
    expect(reviewNumbers(lines, calc)).toEqual([])
  })

  it('제목의 "3분기"도 바꾸고, 수치 파일에 없는 주요 지표 표는 머리도 밀지 않는다', async () => {
    const { lines } = await setup()
    expect(lines.find((l) => l.location === 'b0')?.after).toBe('# 가상기업 누리 2024년 4분기 실적')
    const kpi = blocks(q3).findIndex((b) => b.startsWith('| 구분 | 단위'))
    expect(lines.filter((l) => l.location.startsWith(`b${kpi}:`))).toEqual([])
  })

  it('표를 고친 뒤 남은 지난 값은 한 줄 수치·글머리표·주요 지표 표에만 있다 (다음 작업)', async () => {
    const { calc, periods, lines } = await setup()
    const left = new Set(staleValues(q3, lines, calc, periods.at(-2)!, periods).map((p) => blocks(q3)[Number(p.match(/^b(\d+)/)![1])]!.slice(0, 12)))
    expect([...left].every((b) => !b.startsWith('| (단위'))).toBe(true)
  })
})
