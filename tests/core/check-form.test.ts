import { describe, expect, it } from 'vitest'
import { checkForm, formFromMarkdown, formStale, formSummary } from '../../src/core/check-form'
import type { ReportForm } from '../../src/shared/form'

const md = ['# 실적', '## 매출', '매출은 늘었다.', '광고가 늘었다.', '| 항목 | 2Q24 | 3Q24 |\n| --- | --- | --- |\n| 매출 | 10 | 12 |', '## 비용', '비용은 줄었다.'].join('\n\n')

describe('양식 검사', () => {
  it('쪽을 모르는 보고서는 큰 제목으로 절을 나눈다', () => {
    const f = formFromMarkdown(md)
    expect(f.unit).toBe('절')
    expect(f.pages).toBe(3)
    expect(formSummary(f)).toBe('3절 · 제목 3 · 글 3 · 표 1 · 차트 0')
  })

  it('내용이 달라도 양식이 같으면 문제가 없다', () => {
    const after = md.replace('늘었다.', '줄었다.').replace('| 매출 | 10 | 12 |', '| 매출 | 12 | 15 |')
    expect(checkForm(formFromMarkdown(md), formFromMarkdown(after), '2Q24')).toEqual([])
  })

  it('비운 글 칸, 더한 표, 마지막 기간이 빈 차트를 잡는다', () => {
    const chart = '```chart\n| 항목 | 매출 |\n| --- | --- |\n| 2Q24 | 10 |\n| 3Q24 |  |\n```'
    const after = md.replace('광고가 늘었다.\n\n', '').replace('## 비용', `${chart}\n\n## 비용`)
    expect(checkForm(formFromMarkdown(md), formFromMarkdown(after), '2Q24')).toEqual([
      '2절에 양식에 없는 차트 1개를 더했다',
      '2절 글 칸 1개가 비었다',
      '2절 차트의 마지막 기간 값이 비었다 (3Q24)',
    ])
  })

  it('쪽 수·차트 크기·지난 머리글과 날짜를 잡는다', () => {
    const slot = { location: 'b0', kind: 'chart' as const, page: 1, width: 7000, md: '| 항목 | 값 |\n| --- | --- |\n| 3Q24 | 1 |' }
    const before: ReportForm = {
      unit: '쪽',
      pages: 1,
      page: { w: 19200, h: 10800, landscape: true },
      header: ['2Q24 Earnings Release'],
      footer: [],
      slots: [{ ...slot, size: { cx: 4000000, cy: 2000000 } }, { location: 'b1', kind: 'text', page: 1, width: 7000, md: '2024. 8. 8' }],
    }
    expect(formStale(before)).toEqual(['머리글·바닥글의 기간 "2Q24 Earnings Release"', '1쪽 날짜 "2024. 8. 8"'])
    const after: ReportForm = { ...before, pages: 2, slots: [{ ...slot, size: { cx: 6000000, cy: 2000000 } }, before.slots[1]!] }
    expect(checkForm(before, after, '2Q24')).toEqual([
      '쪽 수가 1에서 2로 바뀌었다',
      '1쪽 차트가 칸 너비를 넘는다',
      '머리글·바닥글이 지난 기간 그대로다: "2Q24 Earnings Release"',
      '날짜가 지난 보고서 그대로다: "2024. 8. 8"',
    ])
  })
})
