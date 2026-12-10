// 합성 수치 파일(fixtures/numbers/hanbit.xlsx)로 1~7단계 코드 부분을 끝까지 돌린다. 정답은 make-hanbit.ts 의 값에서 손으로 셈했다.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { hanbit } from '../../preview/real-data'
import { calculate } from '../../src/core/calculate'
import { findPatterns } from '../../src/core/find-patterns'
import { interpret } from '../../src/core/interpret'
import { matchItems, reportItemsFromMarkdown } from '../../src/core/match-items'
import { applyLines, blocks, mentionedItems, mergeLines, paragraphLine, staleValues, tableLines } from '../../src/core/report-lines'
import { reviewNumbers } from '../../src/core/review'
import { wordings } from '../../src/core/wordings'
import { aliases, thresholds } from '../config'

const { sheet, input } = await hanbit()
const calc = calculate(input)
const cards = findPatterns(input, thresholds)
const fixture = (name: string) => readFileSync(path.resolve(import.meta.dirname, '../../fixtures/hwpx', name), 'utf8')

describe('합성 수치 파일 (가상기업 한빛)', () => {
  it('패턴 후보가 손으로 정한 정답과 같다', () => {
    expect(cards.map((c) => c.id).sort()).toEqual(
      [
        'sign-flip:법인세비용차감전순이익', // 39,700 → -16,200
        'sign-flip:당기순이익(손실)', // 31,000 → -17,200
        'qoq:영업이익', // -38.2%
        'qoq:마케팅비', // +37.9%
        'qoq:기타비용', // +1,025%
        'qoq:법인세비용', // -88.5%
        'flat:인건비', // +0.3%
        'flat:기타영업비용', // +0.5%
        'yoy:영업수익', // +13.6%
        'yoy:영업비용', // +15.4%
        'yoy:기타영업비용', // +25.9%
        'yoy:기타수익', // +13.9%
        'yoy:기타비용', // +296%
        'yoy:법인세비용차감전순이익', // -32.2%
        'yoy:법인세비용', // -20.0%
        'yoy:당기순이익(손실)', // -35.7%
        'streak:영업이익', // 40,000 > 38,400 > 37,700 > 23,300
        'streak:기타비용', // 3,000 < 3,500 < 4,000 < 45,000
        'margin:영업이익', // 7.2% → 4.4%
      ].sort(),
    )
    expect(cards.slice(0, 2).map((c) => c.id.split(':')[0])).toEqual(['sign-flip', 'sign-flip'])
    expect(cards.slice(-2).map((c) => c.id.split(':')[0])).toEqual(['flat', 'flat'])
  })

  it('코드 해석이 손으로 셈한 기여도와 같다', () => {
    const options = interpret(cards, input)
    const label = (id: string) => options[id]!.map((o) => o.label).join(' / ')
    expect(label('qoq:영업이익')).toContain('영업이익 -14,400 중 가장 큰 요인은 영업비용 증가(-23,800)입니다. 영업수익 증가(+9,400)가 일부를 상쇄했습니다.')
    expect(label('sign-flip:법인세비용차감전순이익')).toContain('가장 큰 요인은 기타비용 증가(-41,000)')
    expect(label('sign-flip:당기순이익(손실)')).toContain('가장 큰 요인은 법인세비용차감전순이익 감소(-55,900)')
    expect(label('margin:영업이익')).toContain('7.2%에서 4.4%로')
  })

  it('모든 그래프 점과 해석의 출처가 원본 셀 글자와 같다', () => {
    const text = new Map(sheet.cells.map((c) => [`${sheet.name}!${c.address}`, c.text]))
    const options = Object.values(interpret(cards, input)).flat()
    const sources = [...calc.flatMap((c) => c.sources), ...options.flatMap((o) => o.sources ?? [])]
    expect(sources.length).toBeGreaterThan(0)
    for (const s of sources) expect(text.get(s.at)).toBe(s.text)
  })

  it('합성 3분기 보고서 → 고른 A 문장으로 합성 4분기 보고서와 같다', () => {
    const q3 = `${fixture('q3-report.source.md').replace(/^\|(---\|)+$/m, (s) => s.replaceAll('---', ' --- '))}\n끝.\n`
    const pairs = matchItems(input.items.map((s) => s.item), reportItemsFromMarkdown(q3), aliases).pairs
    const withMentioned = findPatterns({ ...input, mentioned: mentionedItems(q3, pairs) }, thresholds)
    // 지난 보고서에 문장이 있는 영업이익·영업수익 카드를 먼저 묻고, 그 안에서는 기준을 크게 넘은 순
    const first = withMentioned.map((c) => c.id).slice(0, withMentioned.findIndex((c) => !/:영업(이익|수익)$/.test(c.id)))
    expect(first).toEqual(['qoq:영업이익', 'margin:영업이익', 'yoy:영업수익', 'streak:영업이익', 'qoq:영업수익']) // 기준 미만이라 문장 때문에 나온 qoq:영업수익이 마지막
    const pick = (id: string, i: number) => {
      const card = withMentioned.find((c) => c.id === id)!
      const a = wordings(card, calc).find((o) => o.id.endsWith('/A'))!
      return paragraphLine(q3, { card, wording: { option: a }, interpretation: null, cause: null, outlook: null }, [`q${i}`], pairs)
    }
    const lines = mergeLines([...tableLines(q3, calc, pairs, ['1Q', '2Q', '3Q', '4Q']), pick('qoq:영업수익', 0), pick('qoq:영업이익', 1)])
    expect(blocks(applyLines(q3, lines))).toEqual(blocks(fixture('q4-report.edited.md')))
    expect(reviewNumbers(lines, calc)).toEqual([])
    expect(staleValues(q3, lines, calc, '3Q')).toEqual([])
  })
})
