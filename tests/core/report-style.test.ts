import { describe, expect, it } from 'vitest'
import { calculate } from '../../src/core/calculate'
import { findPatterns, type ItemSeries } from '../../src/core/find-patterns'
import { reportStyle, signedPct } from '../../src/core/report-style'
import { viewOptions } from '../../src/core/view-options'
import { wordings } from '../../src/core/wordings'
import { thresholds } from '../config'

const ir = ['## 1. 매출', '| 플랫폼 부문<br>2Q24 +10% YoY, +0.1% QoQ<br>▪ (YoY) 광고 +9%, 톡채널 확대 |', '| --- |', '', '**차트 (세로 막대형)**', '', '| 항목 | 광고 |', '| --- | --- |', ...['3Q23', '4Q23', '1Q24', '2Q24'].map((p, i) => `| ${p} | ${100 + i} |`), '', '본 자료는 추정치이며 달라질 수 있습니다.'].join('\n')
const prose = ['(단위: 백만원)', '', '영업수익은 전분기 대비 4.1% 감소한 520,100백만원입니다.', '', '영업이익은 37,700백만원으로 전분기와 비슷한 수준입니다.'].join('\n')

describe('reportStyle', () => {
  it('숫자 문장의 끝맺음으로 개조식·서술형을, 1% 이상 증감률로 소수 자리를, 차트 머리로 그래프 모양을 읽는다', () => {
    expect(reportStyle(ir)).toEqual({ bullets: true, mark: '▪ ', places: 0, chart: { kind: 'bar', periods: 4 } })
    expect(reportStyle(prose)).toEqual({ bullets: false, mark: '- ', places: 1 })
  })

  it('부호 붙인 증감률: 1% 미만은 한 자리', () => {
    const s = reportStyle(ir)
    expect([signedPct(-4.19, s), signedPct(0.12, s), signedPct(12.6, s)]).toEqual(['-4%', '+0.1%', '+13%'])
  })

  it('개조식 보고서면 증감 문장을 맨 앞에 개조식으로, 그래프는 보고서 차트 모양을 맨 앞에 둔다', () => {
    const item = (name: string, values: number[]): ItemSeries => ({ item: name, unit: '억원', periods: values.map((value, i) => ({ label: `${i + 1}Q24`, value, sources: [] })) })
    const input = { items: [item('매출', [100, 104, 110, 88])] }
    const calc = calculate(input)
    const card = findPatterns(input, thresholds).find((c) => c.id === 'qoq:매출')!
    const style = reportStyle(ir)
    expect(wordings(card, calc, '분기', undefined, style)[0]!.label).toBe('▪ (QoQ) 매출 -20%, 88억원')
    expect(wordings(card, calc, '분기', undefined, reportStyle(prose))[0]!.id).toBe('qoq:매출/A')
    const views = viewOptions([card], input, style)
    expect(views[0]!.chart).toMatchObject({ kind: 'bar' })
    expect(views[0]!.chart!.series[0]!.points).toHaveLength(4)
  })
})
