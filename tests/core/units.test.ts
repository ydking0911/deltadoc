import { describe, expect, it } from 'vitest'
import { hanbit } from '../../preview/real-data'
import { calculate } from '../../src/core/calculate'
import { findPatterns } from '../../src/core/find-patterns'
import { matchItems, reportItemsFromMarkdown } from '../../src/core/match-items'
import { applyLines, blocks, mentionedItems, mergeLines, paragraphLine, staleValues, tableLines } from '../../src/core/report-lines'
import { reviewNumbers } from '../../src/core/review'
import { num, reportUnit, scaleInput } from '../../src/core/units'
import { wordings } from '../../src/core/wordings'
import { aliases, thresholds } from '../config'

describe('units', () => {
  it('보고서의 단위를 꺼낸다', () => {
    expect(['(단위: 십억원)', '(단위 : 억 원)', '(단위: 백만원, 합성 데이터)', '단위 없음', '(단위: %)'].map(reportUnit)).toEqual([
      '십억원', '억원', '백만원', undefined, undefined,
    ])
  })

  it('금액은 100 이상이면 정수, 작으면 소수 한 자리', () => {
    expect([1953.343, 86.043, 8.6043, 23_300, -0.54].map(num)).toEqual(['1,953', '86', '8.6', '23,300', '-0.5'])
  })

  it('억원 보고서면 문장·표·검수가 억원으로 맞는다 (합성 한빛)', async () => {
    const { input } = await hanbit()
    const q3 = [
      '# 2024년 3분기 실적 보고 (가상기업 한빛)',
      '| 항목 | 2분기 | 3분기 | 전분기 대비 |\n| --- | --- | --- | --- |\n| 영업수익 | 5,423 | 5,201 | -4.1% |\n| 영업이익 | 384 | 377 | -1.8% |\n| 당기순이익 | 304 | 310 | +2.0% |',
      '(단위: 억원, 합성 데이터)',
      '영업수익은 전분기 대비 4.1% 감소한 5,201억원입니다.',
      '영업이익은 377억원으로 전분기와 비슷한 수준입니다.',
    ].join('\n\n')
    const scaled = scaleInput(input, reportUnit(q3)!)
    const calc = calculate(scaled)
    const pairs = matchItems(scaled.items.map((s) => s.item), reportItemsFromMarkdown(q3), aliases).pairs
    const cards = findPatterns({ ...scaled, mentioned: mentionedItems(q3, pairs) }, thresholds)
    expect(cards.find((c) => c.id === 'qoq:영업이익')!.evidence[0]).toBe('(4Q 233 − 3Q 377) ÷ 377 = -38.2%')
    const pick = (id: string, i: number) => {
      const card = cards.find((c) => c.id === id)!
      const a = wordings(card, calc).find((o) => o.id.endsWith('/A'))!
      return paragraphLine(q3, { card, wording: { option: a }, interpretation: null, cause: null, outlook: null }, [`q${i}`], pairs)
    }
    const lines = mergeLines([...tableLines(q3, calc, pairs, ['1Q', '2Q', '3Q', '4Q']), pick('qoq:영업수익', 0), pick('qoq:영업이익', 1)])
    const out = blocks(applyLines(q3, lines))
    expect(out[1]).toBe(
      '| 항목 | 3분기 | 4분기 | 전분기 대비 |\n| --- | --- | --- | --- |\n| 영업수익 | 5,201 | 5,295 | +1.8% |\n| 영업이익 | 377 | 233 | -38.2% |\n| 당기순이익 | 310 | -172 | 적자 전환 |',
    )
    expect(out.slice(3)).toEqual(['영업수익은 전분기 대비 1.8% 증가한 5,295억원입니다.', '영업이익은 전분기 대비 38.2% 감소한 233억원입니다.'])
    expect(reviewNumbers(lines, calc)).toEqual([])
    expect(staleValues(q3, lines, calc, '3Q')).toEqual([])
  })

  it('음수를 괄호로 쓰는 표면 괄호로 쓴다', async () => {
    const { input } = await hanbit()
    const q3 = '| 항목 | 2Q | 3Q |\n| --- | --- | --- |\n| 당기순이익 | (12) | 310 |\n\n(단위: 억원)'
    const scaled = scaleInput(input, '억원')
    const pairs = matchItems(scaled.items.map((s) => s.item), reportItemsFromMarkdown(q3), aliases).pairs
    const cell = tableLines(q3, calculate(scaled), pairs, ['1Q', '2Q', '3Q', '4Q']).find((l) => l.location === 'b0:r2:c2')
    expect(cell).toMatchObject({ before: '310', after: '(172)' })
  })
})
