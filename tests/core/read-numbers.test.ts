import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { hanbit } from '../../preview/real-data'
import { csvCells } from '../../src/adapters/csv/parse-csv'
import { readCells } from '../../src/adapters/xlsx/read-cells'
import { findPatterns } from '../../src/core/find-patterns'
import { interpret } from '../../src/core/interpret'
import { readNumbers, type BreakdownRule } from '../../src/core/read-numbers'
import { thresholds } from '../config'
import { readFileSync } from 'node:fs'

const root = path.resolve(import.meta.dirname, '../..')
const rules = JSON.parse(readFileSync(path.join(root, 'config/breakdowns.json'), 'utf8')).rules as BreakdownRule[]

describe('readNumbers', () => {
  it('합성 한빛 xlsx: 머리 행과 기간을 스스로 찾고, 손으로 적은 배치와 같은 패턴이 나온다', async () => {
    const [sheet] = await readCells(path.join(root, 'fixtures/numbers/hanbit.xlsx'))
    const { input, notes } = readNumbers(sheet!, rules)
    expect(notes[0]).toBe('손익계산서 2행을 머리로 읽음: 분기 1Q, 2Q, 3Q, 4Q, 전년 대비 2023 → 2024')
    expect(input.items).toHaveLength(11)
    expect(input.items[0]!.periods.map((p) => `${p.label} ${p.value} ${p.sources[0]!.at}`)).toEqual([
      '1Q 510000 손익계산서!F3', '2Q 542300 손익계산서!G3', '3Q 520100 손익계산서!H3', '4Q 529500 손익계산서!I3',
    ])
    expect(input.margin).toEqual({ revenue: '영업수익', profit: '영업이익' })
    expect(input.breakdowns!.map((b) => b.total)).toEqual(['영업이익', '법인세비용차감전순이익', '당기순이익(손실)', '영업비용']) // 영업비용 = 인건비 + 마케팅비 + 기타영업비용은 행 순서로 찾는다
    const handWritten = (await hanbit()).input
    expect(findPatterns(input, thresholds).map((c) => c.id)).toEqual(findPatterns(handWritten, thresholds).map((c) => c.id))
    expect(interpret(findPatterns(input, thresholds), input)['qoq:영업이익']![0]!.label).toContain('영업이익 -14,400 중 가장 큰 요인은 영업비용 증가(-23,800)')
  })

  it('합성 누리 xlsx: 값 2,000이 연도처럼 보여도 표를 끝까지 읽고, 아래 주요 지표 표는 행에 적힌 단위로 이어 읽는다', async () => {
    const [sheet] = await readCells(path.join(root, 'fixtures/numbers/nuri.xlsx'))
    const { input, notes } = readNumbers(sheet!, rules)
    expect(notes[0]).toContain('분기 1Q23, 2Q23, 3Q23, 4Q23, 1Q24, 2Q24, 3Q24, 4Q24, 전년 대비 2023 → 2024')
    expect(notes[1]).toContain('24행부터 다음 표(주요 지표)도 읽음')
    expect(input.items).toHaveLength(23)
    expect(input.items.filter((s) => s.extra).map((s) => `${s.item}[${s.unit}]`)).toEqual(['거래액[십억원]', '월간 이용자(MAU)[천명]', '임직원 수[명]'])
    expect(input.items.find((s) => s.item === '기타비용')!.periods.map((p) => p.value)).toEqual([1000, 2000, 800, 18000, 900, 1000, 2000, 1000])
  })

  it('가운데 기간이 빈 행도 읽는다: 빈 기간만 빼고 노트에 남긴다. 마지막 두 기간이 비면 뺀다', () => {
    const csv = ['항목,4Q23,1Q24,2Q24,3Q24', '매출,90,100,110,120', '마케팅비,9,,8,7', '신사업,1,2,3,'].join('\n')
    const { input, notes } = readNumbers(csvCells(csv, 'q.csv'), rules)
    expect(input.items.map((s) => `${s.item} ${s.periods.length}`)).toEqual(['매출 4', '마케팅비 3'])
    expect(notes.some((n) => n.includes('마케팅비') && n.includes('빈 기간'))).toBe(true)
  })

  it('연간 CSV(내림차순 연도, 단위 열, 구분 행, 비율 행): 금액 행만 오름차순 연도로 읽는다', () => {
    const csv = ['구분,2025,2024,2023,단위', '손익계산서,,,,백만원', '매출액,"1,200",1000,900,백만원', '영업이익,120,100,95,백만원', '부채비율,80.1,79.0,78.5,%'].join('\n')
    const { input, notes } = readNumbers(csvCells(csv, '요약.csv'), rules)
    expect(notes[0]).toBe('요약.csv 1행을 머리로 읽음: 연도 2023, 2024, 2025')
    expect(input.period).toBe('년')
    expect(input.items.map((s) => `${s.item} ${s.periods.map((p) => p.value).join('/')}`)).toEqual([
      '매출액 900/1000/1200',
      '영업이익 95/100/120',
      '영업비용(매출액−영업이익) 805/900/1080', // 영업비용 행이 없어 계산, 두 셀이 출처
    ])
    expect(input.items[2]!.periods[0]!.sources.map((x) => x.at)).toEqual(['요약.csv!D3', '요약.csv!D4'])
    expect(notes).toContain('영업비용 행이 없어 영업비용(매출액−영업이익)로 계산함')
    expect(input.breakdowns).toEqual([{ total: '영업이익', parts: [{ item: '매출액', sign: 1 }, { item: '영업비용(매출액−영업이익)', sign: -1 }] }])
    expect(input.items[0]!.periods[2]!.sources[0]).toEqual({ file: 'numbers', at: '요약.csv!B3', text: '1,200' })
  })

  it('기간 머리가 없으면 이유를 알린다', () => {
    expect(() => readNumbers(csvCells('항목,값\n매출,1', 'x.csv'))).toThrow('머리 행을 찾지 못했습니다')
  })

  it('단위 열 없는 다음 표(카카오 재무상태표 배치)는 읽지 않고, 단위 열 있는 다음 표 항목은 카드를 내지 않는다', () => {
    const balance = '항목,1Q,2Q\n매출,100,120\n\n항목,1Q,2Q\n자산총계,900,950'
    expect(readNumbers(csvCells(balance, 'a.csv')).input.items.map((s) => s.item)).toEqual(['매출'])
    const kpi = '항목,단위,1Q,2Q\n매출,백만원,100,200\n\n주요 지표,단위,1Q,2Q\n거래액,십억원,10,30\n비중,%,5,6'
    const { input } = readNumbers(csvCells(kpi, 'b.csv'))
    expect(input.items.map((s) => `${s.item}${s.extra ? '*' : ''}`)).toEqual(['매출', '거래액*'])
    expect(findPatterns(input, thresholds).map((c) => c.id).filter((id) => id.includes('거래액'))).toEqual([])
  })
})
