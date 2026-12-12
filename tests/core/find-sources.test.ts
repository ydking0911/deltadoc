import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { checkSources, numberParagraphs } from '../../src/core/find-sources'
import { blocks } from '../../src/core/report-lines'

const q3 = readFileSync(path.resolve(import.meta.dirname, '../../fixtures/hwpx/q3-report.source.md'), 'utf8')
const memo = '외주 개발비가 신규 사업 준비로 늘었다\n\n4분기에 신작 3종을 출시했다\n내년 1분기에 신규 서비스를 연다'
const paragraphs = [...numberParagraphs(q3, 'lastReport'), ...numberParagraphs(memo, 'memo')]

describe('numberParagraphs', () => {
  it('보고서는 제목·표를 빼고 블록 번호를 쓰고, 메모는 줄 번호를 쓴다', () => {
    const report = numberParagraphs(q3, 'lastReport')
    expect(report.map((p) => p.at)).toEqual(['p4', 'p6', 'p7'])
    for (const p of report) expect(blocks(q3)[Number(p.at.slice(1)) - 1]).toBe(p.text)
    expect(numberParagraphs(memo, 'memo').map((p) => `${p.at} ${p.text}`)).toEqual([
      'p1 외주 개발비가 신규 사업 준비로 늘었다',
      'p3 4분기에 신작 3종을 출시했다',
      'p4 내년 1분기에 신규 서비스를 연다',
    ])
  })
})

describe('checkSources', () => {
  it('출처 글은 코드가 번호로 꺼내고, 없는 번호·지어낸 숫자·빈 문장은 버린다', () => {
    const checked = checkSources(
      'qoq:영업이익',
      [
        { kind: 'cause', label: '신규 사업 준비로 외주 개발비가 늘었습니다.', paragraphs: ['memo:p1'] },
        { kind: 'cause', label: '4분기에 신작 3종을 출시했습니다.', paragraphs: ['memo:p3'] },
        { kind: 'cause', label: '신작 5종 출시 비용이 들었습니다.', paragraphs: ['memo:p3'] },
        { kind: 'cause', label: '인건비가 늘었습니다.', paragraphs: ['memo:p9'] },
        { kind: 'cause', label: '표에 따르면 줄었습니다.', paragraphs: ['lastReport:p3'] }, // 표 블록은 번호가 없다
        { kind: 'cause', label: '근거 없는 문장', paragraphs: [] },
        { kind: 'outlook', label: '  ', paragraphs: ['memo:p4'] },
        { kind: 'outlook', label: '내년 1분기에 신규 서비스를 엽니다.', paragraphs: ['memo:p4'] },
      ],
      paragraphs,
    )
    expect(checked.cause.map((o) => [o.id, o.label, o.sources!.map((s) => s.text)])).toEqual([
      ['qoq:영업이익/cause/1', '신규 사업 준비로 외주 개발비가 늘었습니다.', ['외주 개발비가 신규 사업 준비로 늘었다']],
      ['qoq:영업이익/cause/2', '4분기에 신작 3종을 출시했습니다.', ['4분기에 신작 3종을 출시했다']],
    ])
    expect(checked.outlook.map((o) => o.id)).toEqual(['qoq:영업이익/outlook/1'])
    expect(checked.cause.every((o) => o.ai)).toBe(true)
    expect(checked.dropped.map((d) => d.reason)).toEqual([
      '출처에 없는 숫자 5',
      '없는 문단 번호 (memo:p9)',
      '없는 문단 번호 (lastReport:p3)',
      '없는 문단 번호 (번호 없음)',
      '빈 문장',
    ])
  })
})
