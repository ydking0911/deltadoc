import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { matchItems, normalize, reportItemsFromMarkdown, verifyPairs } from '../../src/core/match-items'
import { aliases } from '../config'

const root = path.resolve(import.meta.dirname, '../..')

describe('matchItems', () => {
  it('이름이 같으면 같은 이름, 괄호·띄어쓰기를 빼고 같으면 normalized, 이름 짝이면 alias', () => {
    const r = matchItems(['영업수익', '영업비용', '당기순이익(손실)'], ['영업 비용', '매출', '당기순이익'], aliases)
    expect(r.pairs).toEqual([
      { numbers: '영업비용', report: '영업 비용', how: 'normalized' },
      { numbers: '영업수익', report: '매출', how: 'alias' },
      { numbers: '당기순이익(손실)', report: '당기순이익', how: 'normalized' },
    ])
    expect(r.unmatched).toEqual([])
  })

  it('후보가 둘 이상이면 추측하지 않고 ambiguous 로 남긴다', () => {
    const r = matchItems(['매출액', '영업수익'], ['매출'], aliases)
    expect(r.pairs).toEqual([])
    expect(r.ambiguous).toEqual([{ report: '매출', candidates: ['매출액', '영업수익'] }])
  })

  it('짝이 없으면 unmatched, 한 수치 항목은 한 번만 쓴다', () => {
    const r = matchItems(['영업수익'], ['매출', '매출액', '광고 매출'], aliases)
    expect(r.pairs.map((p) => p.report)).toEqual(['매출'])
    expect(r.unmatched).toEqual(['매출액', '광고 매출'])
  })

  it('normalize 는 괄호 안 글자와 띄어쓰기를 뺀다', () => {
    expect(normalize(' 당기순이익 (손실) ')).toBe('당기순이익')
  })
})

describe('verifyPairs', () => {
  it('두 이름이 원문에 글자 그대로 있는 LLM 짝만 남긴다', () => {
    const text = '| 영업수익 | 520,100 |\n광고형 매출은 늘었다'
    const kept = verifyPairs(
      [
        { numbers: '영업수익', report: '광고형 매출' },
        { numbers: '영업수익', report: '광고 매출' }, // 보고서에 없는 이름
        { numbers: '매출원가', report: '광고형 매출' }, // 수치 파일에 없는 이름
      ],
      ['영업수익', '영업비용'],
      text,
    )
    expect(kept).toEqual([{ numbers: '영업수익', report: '광고형 매출', how: 'llm' }])
  })
})

describe('reportItemsFromMarkdown', () => {
  it('합성 지난 분기 보고서의 표에서 첫 열 항목을 꺼낸다', () => {
    const md = readFileSync(path.join(root, 'fixtures/hwpx/q3-report.source.md'), 'utf8')
    const items = reportItemsFromMarkdown(md)
    expect(items.slice(0, 3)).toEqual(['영업수익', '영업비용', '영업이익'])
    expect(items).not.toContain('항목')
  })
})
