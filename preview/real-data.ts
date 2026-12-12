// data/ 의 실제 공시 수치(커밋 안 함)와 합성 수치 파일을 core 규칙의 입력으로 바꾼다. 미리보기와 확인용.
// ponytail: 파일마다 시트 배치(항목 열, 기간 열)를 여기 손으로 적는다. 항목 맞추기(2단계)가 생기면 그 결과로 바꾼다.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { readCsvCells } from '../src/adapters/csv/read-cells.ts'
import { readCells, type Sheet } from '../src/adapters/xlsx/read-cells.ts'
import type { ItemSeries } from '../src/core/find-patterns.ts'
import type { InterpretInput } from '../src/core/interpret.ts'
import { parseNumber } from '../src/core/parse-number.ts'
import type { ChartPoint } from '../src/shared/charts.ts'

const root = path.resolve(import.meta.dirname, '..')

/** 패턴 기준값 (config/, 코드에 박지 않는다) */
export const thresholds = JSON.parse(readFileSync(path.join(root, 'config/pattern-thresholds.json'), 'utf8')) as import('../src/core/find-patterns.ts').Thresholds

export interface RealData {
  file: string
  sheet: Sheet
  input: InterpretInput
}

function fail(msg: string): never {
  throw new Error(msg)
}

function helpers(sheet: Sheet) {
  const at = (address: string) => sheet.cells.find((c) => c.address === address)
  /** 원본 셀 하나를 그래프의 점으로. 숫자가 아니면 null */
  const point = (label: string, col: string, row: number): ChartPoint | null => {
    const cell = at(`${col}${row}`)
    const value = cell ? parseNumber(cell.text) : null
    return cell && value !== null ? { label, value, sources: [{ file: 'numbers', at: `${sheet.name}!${cell.address}`, text: cell.text }] } : null
  }
  /** A열 항목 이름 → 행. 같은 이름이 여러 번이면 from 행 이후 첫 번째 */
  const rowOf = (label: string, from = 1) =>
    sheet.cells.find((c) => c.col === 1 && c.row >= from && c.text.trim() === label)?.row ?? fail(`항목 없음: ${label}`)
  return { at, point, rowOf }
}

/** 카카오 배치의 손익계산서: A 항목, B 2023, C 2024, F~I 2024 1~4Q. 영업수익부터 당기순이익(손실)까지 */
async function quarterly(file: string) {
  const [sheet] = await readCells(file)
  if (!sheet) fail(`시트가 없습니다: ${file}`)
  const { point, rowOf } = helpers(sheet)
  const Q = ['F', 'G', 'H', 'I']
  const first = rowOf('영업수익')
  const last = rowOf('당기순이익(손실)')
  const items = sheet.cells
    .filter((c) => c.col === 1 && c.row >= first && c.row <= last)
    .flatMap((c): ItemSeries[] => {
      const periods = Q.map((col, i) => point(`${i + 1}Q`, col, c.row))
      const [y0, y1] = [point('2023', 'B', c.row), point('2024', 'C', c.row)]
      if (periods.some((p) => p === null)) return []
      const name = c.text.trim()
      return [{ item: name, unit: '백만원', periods: periods as ChartPoint[], ...(y0 && y1 ? { yoy: { before: y0, after: y1 } } : {}), profit: name.includes('이익') }]
    })
  return { sheet, items }
}

/** 카카오 2024 연결재무제표 */
export async function kakao(): Promise<RealData> {
  const file = path.join(root, 'data/카카오/통계자료/2024_연결재무제표_kakao_c.xlsx')
  const { sheet, items } = await quarterly(file)
  return {
    file: path.basename(file),
    sheet,
    input: {
      items,
      margin: { revenue: '영업수익', profit: '영업이익' },
      breakdowns: [
        { total: '영업이익', parts: [{ item: '영업수익', sign: 1 }, { item: '영업비용', sign: -1 }] },
        {
          total: '법인세비용차감전순이익',
          parts: [
            { item: '영업이익', sign: 1 },
            { item: '기타수익', sign: 1 },
            { item: '기타비용', sign: -1 },
            { item: '금융수익', sign: 1 },
            { item: '금융비용', sign: -1 },
            { item: '지분법이익', sign: 1 },
            { item: '지분법손실', sign: -1 },
          ],
        },
        { total: '당기순이익(손실)', parts: [{ item: '법인세비용차감전순이익', sign: 1 }, { item: '법인세비용', sign: -1 }] },
      ],
    },
  }
}

/** 합성 수치 파일 (가상기업 한빛, fixtures/numbers/hanbit.xlsx). 카카오와 같은 배치. 저장소에 있으므로 테스트도 쓴다 */
export async function hanbit(): Promise<RealData> {
  const file = path.join(root, 'fixtures/numbers/hanbit.xlsx')
  const { sheet, items } = await quarterly(file)
  return {
    file: path.basename(file),
    sheet,
    input: {
      items,
      margin: { revenue: '영업수익', profit: '영업이익' },
      breakdowns: [
        { total: '영업이익', parts: [{ item: '영업수익', sign: 1 }, { item: '영업비용', sign: -1 }] },
        { total: '영업비용', parts: [{ item: '인건비', sign: 1 }, { item: '마케팅비', sign: 1 }, { item: '기타영업비용', sign: 1 }] },
        { total: '법인세비용차감전순이익', parts: [{ item: '영업이익', sign: 1 }, { item: '기타수익', sign: 1 }, { item: '기타비용', sign: -1 }] },
        { total: '당기순이익(손실)', parts: [{ item: '법인세비용차감전순이익', sign: 1 }, { item: '법인세비용', sign: -1 }] },
      ],
    },
  }
}

/** 기아 요약재무제표 2022~2025 연간 CSV. B 2025, C 2024, D 2023, E 2022, F 단위 */
export async function kia(): Promise<RealData> {
  const file = path.join(root, 'data/기아/통계자료/요약재무제표_2022-2025_K-IFRS연결.csv')
  const sheet = await readCsvCells(file)
  const { at, point } = helpers(sheet)
  const cols: [string, string][] = [['E', '2022'], ['D', '2023'], ['C', '2024'], ['B', '2025']]
  const items = sheet.cells
    .filter((c) => c.col === 1 && at(`F${c.row}`)?.text === '백만원')
    .flatMap((c): ItemSeries[] => {
      const periods = cols.map(([col, label]) => point(label, col, c.row))
      if (periods.some((p) => p === null)) return []
      const name = c.text.trim()
      return [{ item: name, unit: '백만원', periods: periods as ChartPoint[], profit: name.includes('이익') }]
    })
  // 영업비용은 파일에 없다. 매출액 − 영업이익으로 계산하고, 두 셀을 모두 근거로 단다
  const rev = items.find((s) => s.item === '매출액') ?? fail('매출액 없음')
  const op = items.find((s) => s.item === '영업이익') ?? fail('영업이익 없음')
  const cost: ItemSeries = {
    item: '영업비용(매출액−영업이익)',
    unit: '백만원',
    periods: rev.periods.map((r, i) => ({ label: r.label, value: r.value - op.periods[i]!.value, sources: [...r.sources, ...op.periods[i]!.sources] })),
  }
  return {
    file: path.basename(file),
    sheet,
    input: {
      period: '년',
      items: [...items, cost],
      margin: { revenue: '매출액', profit: '영업이익' },
      breakdowns: [
        { total: '영업이익', parts: [{ item: '매출액', sign: 1 }, { item: cost.item, sign: -1 }] },
        { total: '자산', parts: [{ item: '부채', sign: 1 }, { item: '자본', sign: 1 }] },
        { total: '차입금', parts: [{ item: '단기차입금', sign: 1 }, { item: '장기차입금', sign: 1 }] },
      ],
    },
  }
}
