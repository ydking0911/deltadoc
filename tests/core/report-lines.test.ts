import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { calculate } from '../../src/core/calculate'
import { findPatterns, numberNames, type ItemSeries } from '../../src/core/find-patterns'
import type { InterpretInput } from '../../src/core/interpret'
import { matchItems, reportItemsFromMarkdown } from '../../src/core/match-items'
import { applyLines, blocks, bulletLines, chartLines, compareReports, figureLines, mentionedItems, mergeLines, paragraphLine, periodsOf, proseLines, staleValues, tableLines } from '../../src/core/report-lines'
import { reviewNumbers } from '../../src/core/review'
import { wordings } from '../../src/core/wordings'
import type { Card, Selection } from '../../src/shared/choices'
import { thresholds } from '../config'

const fixture = (name: string) => readFileSync(path.resolve(import.meta.dirname, '../../fixtures/hwpx', name), 'utf8')
// source.md 는 손으로 쓴 원본이라 kordoc이 HWPX를 읽은 모양(edited.md)과 두 군데 다르다: 끝의 "끝.", 표 구분 행 "| --- |"
const q3 = `${fixture('q3-report.source.md').replace(/^\|(---\|)+$/m, (s) => s.replaceAll('---', ' --- '))}\n끝.\n`
const q4 = fixture('q4-report.edited.md')

let cell = 0
const item = (name: string, values: number[], extra: Partial<ItemSeries> = {}): ItemSeries => ({
  item: name,
  unit: '백만원',
  periods: values.map((value, i) => ({ label: `${i + 2}Q`, value, sources: [{ file: 'numbers', at: `손익!B${++cell}`, text: String(value) }] })),
  ...extra,
})

// 합성 fixture(가상기업 한빛) 2Q, 3Q, 4Q
const input: InterpretInput = {
  items: [item('영업수익', [542_300, 520_100, 529_500]), item('영업비용', [503_900, 482_400, 506_200]), item('영업이익', [38_400, 37_700, 23_300], { profit: true })],
  margin: { revenue: '영업수익', profit: '영업이익' },
}
const periods = ['2Q', '3Q', '4Q']
const calc = calculate(input)
const pairs = matchItems(input.items.map((s) => s.item), reportItemsFromMarkdown(q3)).pairs

const pickA = (card: Card): Selection => ({
  card,
  wording: { option: wordings(card, calc).find((o) => o.id.endsWith('/A'))! },
  interpretation: null,
  cause: null,
  outlook: null,
})

describe('report-lines', () => {
  it('합성 3분기 보고서 + 고른 A 문장 → 합성 4분기 보고서와 같다', () => {
    const cards = findPatterns({ ...input, mentioned: mentionedItems(q3, pairs) }, thresholds)
    // 영업수익은 +1.8%라 급변이 아니지만, 지난 보고서에 문장이 있으므로 카드가 나온다
    expect(cards.map((c) => c.id)).toContain('qoq:영업수익')
    const chosen = ['qoq:영업수익', 'qoq:영업이익'].map((id) => cards.find((c) => c.id === id)!)
    const table = tableLines(q3, calc, pairs, periods)
    const lines = mergeLines([...table, ...chosen.map((c, i) => paragraphLine(q3, pickA(c), [`q${i}`], pairs))])
    expect(lines).toHaveLength(14) // 제목, 표 머리 2칸, 표 숫자 9칸, 문장 2개 (기획서 9.1과 같은 14곳)
    expect(blocks(applyLines(q3, lines))).toEqual(blocks(q4))
    expect(reviewNumbers(lines, calc)).toEqual([])
    expect(staleValues(q3, lines, calc, '3Q', periods)).toEqual([])
  })

  it('영업수익 문장을 고르지 않으면 지난 값이 남은 문단을 잡는다', () => {
    const cards = findPatterns(input, thresholds)
    const lines = [...tableLines(q3, calc, pairs, periods), paragraphLine(q3, pickA(cards.find((c) => c.id === 'qoq:영업이익')!), ['q1'], pairs)]
    expect(staleValues(q3, lines, calc, '3Q', periods)).toEqual([
      'b5: 지난 값 "4.1%"가 남아 있다 (rate:영업수익:2Q→3Q)',
      'b5: 지난 값 "520,100"가 남아 있다 (value:영업수익:3Q)',
    ])
  })

  it('이익률 카드는 영업이익 문단에 합친다', () => {
    const cards = findPatterns(input, thresholds)
    const qoq = paragraphLine(q3, pickA(cards.find((c) => c.id === 'qoq:영업이익')!), ['q1'], pairs)
    const margin = paragraphLine(q3, pickA(cards.find((c) => c.id === 'margin:영업이익')!), ['q2'], pairs)
    const [merged] = mergeLines([qoq, margin])
    expect(merged!.after).toBe('영업이익은 전분기 대비 38.2% 감소한 23,300백만원입니다. 영업이익률은 7.2%에서 4.4%로 2.8%p 하락했습니다.')
    expect(merged!.choiceIds).toEqual(['q1', 'q2'])
    expect(reviewNumbers([merged!], calc)).toEqual([])
  })

  it('보고서에 문단이 없는 항목은 마지막 항목 문단 뒤에 새 문단으로 넣는다', () => {
    const cards = findPatterns({ ...input, mentioned: ['영업비용'] }, thresholds)
    const l = paragraphLine(q3, pickA(cards.find((c) => c.id === 'qoq:영업비용')!), ['q1'], pairs)
    expect(l.location).toBe('b6+영업비용')
    expect(blocks(applyLines(q3, [l]))[7]).toBe('영업비용은 전분기 대비 4.9% 증가한 506,200백만원입니다.')
  })

  it('문단이 없는 항목이 여럿이면 항목마다 고른 순서대로 따로 문단을 만든다', () => {
    const md = q3.replace(/영업수익은 전분기 대비[^\n]*\n\n/, '') // 영업수익 문단도 없는 보고서
    const cards = findPatterns({ ...input, mentioned: ['영업비용', '영업수익'] }, thresholds)
    const card = (id: string) => cards.find((c) => c.id === id)!
    const lines = mergeLines([
      paragraphLine(md, pickA(card('qoq:영업비용')), ['q1'], pairs),
      paragraphLine(md, pickA(card('qoq:영업수익')), ['q2'], pairs),
    ])
    expect(lines.map((l) => l.location)).toEqual(['b5+영업비용', 'b5+영업수익'])
    expect(blocks(applyLines(md, lines)).slice(6, 8)).toEqual([
      '영업비용은 전분기 대비 4.9% 증가한 506,200백만원입니다.',
      '영업수익은 전분기 대비 1.8% 증가한 529,500백만원입니다.',
    ])
  })

  it('지난 글이 위치의 글과 다르면 반영하지 않는다', () => {
    expect(() => applyLines(q3, [{ location: 'b5', before: '다른 글', after: 'x', basis: [], choiceIds: [] }])).toThrow('지난 글이 다르다')
    expect(() => applyLines(q3, [{ location: 'b99', before: '', after: 'x', basis: [], choiceIds: [] }])).toThrow('보고서에 없는 위치')
  })

  it('글머리표는 줄 단위로 고치고 지운다. 지운 줄이 있어도 뒤 줄 번호는 그대로, 다 지운 블록은 빠진다', () => {
    const md = '# 제목\n\n- 가\n- 나\n- 다\n\n1) 각주\n\n끝'
    const l = (location: string, before: string, after: string) => ({ location, before, after, basis: [], choiceIds: [] })
    expect(applyLines(md, [l('b1:l0', '- 가', ''), l('b1:l2', '- 다', '- 라'), l('b2:l0', '1) 각주', '')])).toBe('# 제목\n\n- 나\n- 라\n\n끝\n')
    expect(() => applyLines(md, [l('b1:l1', '- 가', '')])).toThrow('지난 글이 다르다')
  })

  it('이번 기간이 이미 있는 표, 연도 붙은 머리(3Q24)는 건드리지 않는다', () => {
    expect(tableLines(q4, calc, pairs, periods)).toEqual([])
    expect(tableLines(q3.replace('| 2분기 | 3분기 |', '| 2Q24 | 3Q24 |'), calc, pairs, periods)).toEqual([])
  })

  it('이익률 행은 계산한 이익률과 %p로 채우고, 단위 글자(%pt)는 지난 칸을 따른다', () => {
    const md = q3.replace('| 영업이익 | 38,400 | 37,700 | -1.8% |', '| 영업이익 | 38,400 | 37,700 | -1.8% |\n| 영업이익률 | 7.1% | 7.2% | +0.2%pt |')
    const p = matchItems(numberNames(input), reportItemsFromMarkdown(md)).pairs
    expect(p.find((x) => x.report === '영업이익률')).toMatchObject({ numbers: '영업이익률', how: 'same' })
    const lines = tableLines(md, calc, p, periods)
    expect(blocks(applyLines(md, lines))[2]).toContain('| 영업이익률 | 7.2% | 4.4% | -2.8%pt |')
    expect(reviewNumbers(lines, calc)).toEqual([])
    // 이익률 문장을 고치지 않으면 지난 이익률이 남은 것을 잡는다
    const withPara = `${md}\n\n영업이익률은 7.2%입니다.\n`
    expect(staleValues(withPara, tableLines(withPara, calc, p, periods), calc, '3Q', periods)).toContain('b8: 지난 값 "7.2%"가 남아 있다 (margin:영업이익률:3Q)')
  })

  it('표에 "적자 지속" 같은 말 표기가 있으면 띄어쓰기까지 따르고, 둘 다 적자인 대비 칸도 말로 쓴다', () => {
    const loss: InterpretInput = { items: [item('영업이익', [-1_000, -2_000, -500], { profit: true }), item('영업수익', [542_300, 520_100, -100])] }
    const md = q3.replace('| 영업이익 | 38,400 | 37,700 | -1.8% |', '| 영업이익 | -1,000 | -2,000 | 적자 지속 |')
    const cell = (loc: string) => tableLines(md, calculate(loss), pairs, periods).find((l) => l.location === loc)?.after
    expect([cell('b2:r4:c3'), cell('b2:r2:c3')]).toEqual(['적자 지속', '적자 전환'])
  })

  it('증감률이 없으면(흑자 → 적자) 대비 칸에 지난 증감률을 남기지 않는다', () => {
    const flip: InterpretInput = { items: [item('영업이익', [38_400, 37_700, -5_000], { profit: true })] }
    const c = calculate(flip)
    const cellOf = (ls: ReturnType<typeof tableLines>) => ls.find((l) => l.location === 'b2:r4:c3')
    expect(cellOf(tableLines(q3, c, pairs, periods))).toMatchObject({ before: '-1.8%', after: '적자전환', basis: ['value:영업이익:3Q', 'value:영업이익:4Q'] })
  })
})

describe('compareReports (9단계 결과 확인)', () => {
  const md = '# 제목\n\n| 항목 | 3분기 |\n|---|---|\n| 영업이익 | 23,300 |\n\n영업이익은 23,300백만원입니다.\n'

  it('띄어쓰기 수와 표 구분 줄 모양이 달라도 같다고 본다', () => {
    const got = '# 제목\n\n| 항목 |  3분기 |\n| --- | --- |\n| 영업이익 | 23,300 |\n\n영업이익은  23,300백만원입니다.\n'
    expect(compareReports(md, got)).toEqual([])
  })

  it('md의 그래프 블록과 DOCX의 차트 머리 + 데이터 표를 같다고 보고, 값이 다르면 잡는다', () => {
    const spec = { kind: 'bar', series: [{ name: '광고', points: [{ label: '3Q24', value: 100 }, { label: '4Q24', value: 120 }] }] }
    const want = `${md}\n\`\`\`chart\n${JSON.stringify(spec)}\n\`\`\`\n`
    const docx = (v: number) => `${md}\n**차트 (세로 막대형)**\n\n| 항목 | 광고 |\n| --- | --- |\n| 3Q24 | 100 |\n| 4Q24 | ${v} |\n`
    expect(compareReports(want, docx(120))).toEqual([])
    expect(compareReports(want, docx(130))).toEqual(['5번째 블록 표 3행 2열: 기대 "120" / 결과 "130"'])
  })

  it('다른 칸에 들어간 숫자, 바뀐 문단, 빠진 블록을 잡는다', () => {
    const got = '# 제목\n\n| 항목 | 3분기 |\n|---|---|\n| 23,300 | 영업이익 |\n\n영업이익은 23,000백만원입니다.\n'
    expect(compareReports(md, got)).toEqual([
      '2번째 블록 표 2행 1열: 기대 "영업이익" / 결과 "23,300"',
      '2번째 블록 표 2행 2열: 기대 "23,300" / 결과 "영업이익"',
      '3번째 블록: 기대 "영업이익은 23,300백만원입니다." / 결과 "영업이익은 23,000백만원입니다."',
    ])
    expect(compareReports(md, '# 제목\n')).toHaveLength(2)
    expect(compareReports(md, `${md}\n덧붙은 문단\n`)).toEqual(['4번째 블록: 기대하지 않은 글 "덧붙은 문단"'])
  })
})

describe('지난해 같은 분기 값이 없을 때 (카카오처럼 한 해 분기만)', () => {
  const pt = (label: string, value: number) => ({ label, value, sources: [{ file: 'numbers' as const, at: `손익!${label}`, text: String(value) }] })
  const yearOnly: InterpretInput = {
    items: [{ ...item('영업수익', [2_003, 1_919, 1_953]), yoy: { before: pt('2023', 7_557), after: pt('2024', 7_864) } }],
  }
  const c = calculate(yearOnly)
  const md = [
    '# 가상 2024년 3분기 실적',
    '영업수익 +7% YoY, -4.2% QoQ',
    '- (YoY) 영업수익 +7%, 광고 회복',
    '| 항목 | 2Q | 3Q | YoY | QoQ |\n|---|---|---|---|---|\n| 영업수익 | 2,003 | 1,919 | 7% | -4% |',
  ].join('\n\n')
  const ps = matchItems(['영업수익'], reportItemsFromMarkdown(md)).pairs

  it('표의 YoY 칸은 전분기 대비 값을 넣지 않고 "-"로 비운다', () => {
    const row = blocks(applyLines(md, tableLines(md, c, ps, periods))).at(-1)!.split('\n')[2]
    expect(row).toBe('| 영업수익 | 1,919 | 1,953 | - | +2% |')
  })

  it('한 줄 수치의 모르는 YoY는 지난 값이라 빼고, 설명 글머리표는 지운다', () => {
    const [fig] = figureLines(md, c, ps, periods)
    expect(fig).toMatchObject({ location: 'b1', after: '영업수익 +1.8% QoQ │ FY24 +4% YoY' })
    expect(reviewNumbers([fig!], c)).toEqual([])
    expect(bulletLines(md, c, ps, periods).cleared).toMatchObject([{ location: 'b2:l0', after: '' }])
  })
})

describe('실제 IR 모양 (카카오에서 찾은 것)', () => {
  const md = ['| (단위: 십억원) | 1Q | 2Q | 3Q | YoY | QoQ |', '| --- | --- | --- | --- | --- | --- |', '| 매출 | 100 | 110 | 120 | 20% | 9% |', '| 당기순이익 | 5 | 6 | 7 | 40% | 17% |', '| 당기순이익률 | 5.0% | 5.5% | 5.8% | 0.8%p | 0.4%p |', '| 마케팅비 | 9 | 8 | 7 | -22% | -13% |', '', '광고 3Q24 +9% YoY, +10% QoQ'].join('\n')

  it('한 줄 수치("광고 3Q24 +9% YoY")의 항목 이름을 읽는다', () => {
    expect(reportItemsFromMarkdown(md)).toContain('광고')
  })

  it('영업이익이 아닌 이익 항목도 이익률을 계산하고, 수치 파일에 없는 기간의 칸은 지난 값을 남기지 않고 비운다', () => {
    const real: InterpretInput = {
      // 마케팅비는 2Q 값이 없다 (read-numbers 가 빈 기간을 빼고 읽은 모양)
      items: [item('매출', [100, 110, 120, 125]), item('영업이익', [10, 11, 12, 13], { profit: true }), item('당기순이익', [5, 6, 7, 10], { profit: true }), { ...item('마케팅비', [9, 7, 6]), periods: item('마케팅비', [9, 7, 6]).periods.map((p, i) => ({ ...p, label: ['1Q', '3Q', '4Q'][i]! })) }],
      margin: { revenue: '매출', profit: '영업이익' },
    }
    real.items.forEach((s) => s.periods.forEach((p, i) => s.item !== '마케팅비' && (p.label = `${i + 1}Q`)))
    const c = calculate(real)
    expect(c.find((x) => x.id === 'margin:당기순이익률:4Q')?.value).toBeCloseTo(8)
    const p = matchItems(numberNames(real), reportItemsFromMarkdown(md)).pairs
    const lines = tableLines(md, c, p, ['1Q', '2Q', '3Q', '4Q'])
    const out = applyLines(md, lines)
    expect(out).toContain('| 당기순이익률 | 5.5% | 5.8% | 8.0% |')
    expect(out).toContain('| 마케팅비 |  | 7 | 6 |')
  })
})

describe('chartLines', () => {
  it('차트 열은 지난 값이 맞는 항목으로 찾아 한 기간 밀고, 못 찾은 열은 지난 값을 옮기고 이번 기간은 비운다', () => {
    const md = ['**차트 (세로 막대형)**', '', '| 항목 | 플랫폼 | 기타 | 합계 |', '| --- | --- | --- | --- |', '| 1Q | 100 | 7 | 211 |', '| 2Q | 110 | 8 | 221 |', '| 3Q | 120 | 9 | 241 |', '', '| 항목 | OPM |', '| --- | --- |', '| 1Q | 10 |', '| 2Q | 10.0 |', '| 3Q | 10.0 |'].join('\n')
    const real: InterpretInput = {
      // 이름이 같은 "기타"는 다른 뜻이라 값이 맞지 않는다. 합계는 매출(반올림 차이 1까지)
      items: [item('매출', [210, 220, 240, 250]), item('플랫폼 부문', [100, 110, 120, 125]), item('기타', [1, 2, 3, 4]), item('영업이익', [21, 22, 24, 30], { profit: true })],
      margin: { revenue: '매출', profit: '영업이익' },
    }
    real.items.forEach((s) => s.periods.forEach((p, i) => (p.label = `${i + 1}Q`)))
    const c = calculate(real)
    const lines = chartLines(md, c, ['1Q', '2Q', '3Q', '4Q'])
    const out = applyLines(md, lines)
    expect(out).toContain('| 2Q | 110 | 8 | 220 |')
    expect(out).toContain('| 4Q | 125 |  | 250 |')
    expect(out).toContain('| 4Q | 12.0 |')
    expect(reviewNumbers(lines, c)).toEqual([])
  })
})

describe('proseLines (고르지 않은 이야기의 지난 문장)', () => {
  it('증감률·금액을 이번 값으로, 증가·감소를 부호에 맞게 바꾸고, 판단 말이 남는 문장은 지운다', () => {
    const lines = proseLines(q3, calc, pairs, periods)
    expect(lines.map((l) => [l.before, l.after])).toEqual([
      ['영업수익은 전분기 대비 4.1% 감소한 520,100백만원입니다.', '영업수익은 전분기 대비 1.8% 증가한 529,500백만원입니다.'],
      ['영업이익은 37,700백만원으로 전분기와 비슷한 수준입니다.', ''], // 38% 줄었는데 "비슷한 수준"은 틀린 말이 된다
    ])
    expect(reviewNumbers(lines, calc)).toEqual([])
  })

  it('한 문장에 항목이 여럿이면 숫자마다 앞의 항목 값으로 바꾼다', () => {
    const md = '## 실적\n\n영업수익은 520,100백만원, 영업이익은 37,700백만원입니다.'
    expect(proseLines(md, calc, pairs, periods).map((l) => l.after)).toEqual(['영업수익은 529,500백만원, 영업이익은 23,300백만원입니다.'])
  })

  it('지난 값이 아닌 금액(다른 기간·다른 단위)이 있으면 바꾸지 않고 지운다', () => {
    const shifted = '## 실적\n\n영업수익은 전분기 542,300백만원에서 520,100백만원이 되었습니다.'
    const unit = '## 실적\n\n영업수익은 전분기 대비 4.1% 감소한 5,201억원입니다.'
    expect(proseLines(shifted, calc, pairs, periods).map((l) => l.after)).toEqual([''])
    expect(proseLines(unit, calc, pairs, periods).map((l) => l.after)).toEqual([''])
  })

  it('같은 문단에 고른 이야기가 있으면 고른 줄이 자동 줄을 덮는다', () => {
    const [auto] = proseLines(q3, calc, pairs, periods)
    const chosen = { ...auto!, after: '영업수익은 4분기 529,500백만원입니다.', choiceIds: ['q1'] }
    expect(mergeLines([auto!, chosen])).toEqual([chosen])
  })
})

describe('periodsOf', () => {
  const at = (...labels: string[]) => ({ periods: labels.map((label) => ({ label })) })
  it('항목마다 빈 기간이 달라도 모든 기간을 시간 순으로 모은다', () => {
    expect(periodsOf([at('2Q23', '4Q23', '1Q24'), at('2Q23', '3Q23', '4Q23', '1Q24')])).toEqual(['2Q23', '3Q23', '4Q23', '1Q24'])
  })
  it('연도 없는 분기는 해를 넘을 수 있어 기간이 가장 많은 항목의 순서를 쓴다', () => {
    expect(periodsOf([at('3Q', '1Q'), at('3Q', '4Q', '1Q')])).toEqual(['3Q', '4Q', '1Q'])
  })
})

describe('proseLines (②에서 넘어오는 비교·판단 문장)', () => {
  it('지난 숫자가 없어도 비교·판단 말이 있으면 지난 분기 이야기라 지우고, 틀 문장은 남긴다', () => {
    const md = '## 비용\n\n(QoQ) 보수적인 채용 기조 유지\n\n보수적인 채용기조 유지, -709명 YoY, -6명 QoQ\n\n모바일, PC, 기타\n\n본 자료는 연결 기준으로 작성되었습니다.'
    expect(proseLines(md, calc, pairs, periods).map((l) => [l.location, l.after])).toEqual([['b1', ''], ['b2', '']])
  })

  it('숫자를 이번 값으로 바꾼 문장은 기간 이름도 이번 기간으로 바꾼다', () => {
    const md = '## 실적\n\n3분기 영업수익은 520,100백만원입니다.'
    expect(proseLines(md, calc, pairs, periods).map((l) => l.after)).toEqual(['4분기 영업수익은 529,500백만원입니다.'])
  })
})
