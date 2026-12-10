// 실제 공시 엑셀(data/, 커밋 안 함)로 카드와 그래프를 만들어 data/.preview/cards.json 에 쓴다.
// 실행: npm run preview:data -- <xlsx 경로>   (기본: 카카오 2024 연결재무제표)
// ponytail: 패턴은 아직 손으로 고른다. core 패턴 규칙이 생기면 그 결과로 바꾼다.
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { readCells, type Sheet } from '../src/adapters/xlsx/read-cells.ts'
import { chooseChart, type ChartInput } from '../src/core/choose-chart.ts'
import { parseNumber } from '../src/core/parse-number.ts'
import type { ChartPoint } from '../src/shared/charts.ts'

const root = path.resolve(import.meta.dirname, '..')
const file = process.argv[2] ?? path.join(root, 'data/카카오/통계자료/2024_연결재무제표_kakao_c.xlsx')
const [sheet] = await readCells(file)
if (!sheet) throw new Error(`시트가 없습니다: ${file}`)

const at = (s: Sheet, address: string) => s.cells.find((c) => c.address === address)
/** A열에서 항목 이름으로 행을 찾는다. 같은 이름이 여러 번 나오면 from 행 이후 첫 번째 */
const rowOf = (label: string, from = 1) =>
  sheet.cells.find((c) => c.col === 1 && c.row >= from && c.text.trim() === label)?.row ?? fail(`항목 없음: ${label}`)
function fail(msg: string): never {
  throw new Error(msg)
}

/** 원본 셀 하나를 그래프의 점으로 */
const point = (label: string, col: string, row: number): ChartPoint => {
  const cell = at(sheet, `${col}${row}`) ?? fail(`셀 없음: ${col}${row}`)
  const value = parseNumber(cell.text) ?? fail(`숫자 아님: ${cell.address} "${cell.text}"`)
  return { label, value, sources: [{ file: 'numbers', at: `${sheet.name}!${cell.address}`, text: cell.text }] }
}
/** 두 셀로 계산한 점. 계산에 쓴 셀을 모두 근거로 단다 */
const derived = (label: string, value: number, ...from: ChartPoint[]): ChartPoint => ({
  label,
  value,
  sources: from.flatMap((p) => p.sources),
})
const pct = (a: number, b: number) => ((b - a) / Math.abs(a)) * 100

// 손익계산서 블록: 4행 머리, 5행 열 이름 (B:2023 C:2024 F~I: 2024 1~4Q)
const Q = ['F', 'G', 'H', 'I'] as const
const QL = ['1Q', '2Q', '3Q', '4Q']
const rev = rowOf('영업수익')
const cost = rowOf('영업비용')
const op = rowOf('영업이익')
const etc = rowOf('기타비용')
const net = rowOf('당기순이익(손실)')
const bsStart = rowOf('항목', 20) // 재무상태표 블록
const curL = rowOf('유동부채', bsStart)
const nonCurL = rowOf('비유동부채', bsStart)
const equity = rowOf('자본총계', bsStart)
const total = rowOf('부채와자본총계', bsStart)

const opQ = Q.map((c, i) => point(QL[i]!, c, op))
const revQ = Q.map((c, i) => point(QL[i]!, c, rev))
const costQ = Q.map((c, i) => point(QL[i]!, c, cost))

const inputs: { id: string; title: string; input: ChartInput }[] = [
  {
    id: 'op-qoq',
    title: `영업이익 전분기 대비 ${pct(opQ[2]!.value, opQ[3]!.value).toFixed(1)}%`,
    input: { pattern: 'qoq', item: '영업이익', unit: '백만원', before: opQ[2]!, after: opQ[3]! },
  },
  {
    id: 'op-contribution',
    title: '영업이익 감소: 영업수익 증가보다 영업비용 증가가 컸다',
    input: {
      pattern: 'contribution',
      item: '영업이익 3Q → 4Q',
      unit: '백만원',
      start: opQ[2]!,
      parts: [
        derived('영업수익 증가', revQ[3]!.value - revQ[2]!.value, revQ[2]!, revQ[3]!),
        derived('영업비용 증가', -(costQ[3]!.value - costQ[2]!.value), costQ[2]!, costQ[3]!),
      ],
      end: opQ[3]!,
    },
  },
  {
    id: 'margin',
    title: `영업이익률 ${((opQ[2]!.value / revQ[2]!.value) * 100).toFixed(1)}% → ${((opQ[3]!.value / revQ[3]!.value) * 100).toFixed(1)}%`,
    input: {
      pattern: 'margin',
      unit: '백만원',
      revenue: revQ,
      margin: QL.map((l, i) => derived(l, (opQ[i]!.value / revQ[i]!.value) * 100, opQ[i]!, revQ[i]!)),
    },
  },
  {
    id: 'net-flip',
    title: '당기순이익 4분기 적자 전환',
    input: { pattern: 'sign-flip', item: '당기순이익', unit: '백만원', points: Q.map((c, i) => point(QL[i]!, c, net)) },
  },
  {
    id: 'etc-streak',
    title: '기타비용 3분기 연속 증가',
    input: { pattern: 'streak', item: '기타비용', unit: '백만원', points: Q.map((c, i) => point(QL[i]!, c, etc)) },
  },
  {
    id: 'op-yoy',
    title: `연간 영업이익 전년 대비 +${pct(point('', 'B', op).value, point('', 'C', op).value).toFixed(1)}%`,
    input: { pattern: 'yoy', item: '연간 영업이익', unit: '백만원', before: point('2023', 'B', op), after: point('2024', 'C', op) },
  },
  {
    id: 'bs-share',
    title: '4분기 말 부채와 자본 구성',
    input: {
      pattern: 'share',
      item: '부채와 자본 구성 (4Q)',
      unit: '백만원',
      total: point('부채와자본총계', 'I', total),
      parts: [point('유동부채', 'I', curL), point('비유동부채', 'I', nonCurL), point('자본총계', 'I', equity)],
    },
  },
]

const out = {
  file: path.basename(file),
  sheet,
  cards: inputs.map(({ id, title, input }) => ({ id, title, chart: chooseChart(input) })),
}
const dir = path.join(root, 'data/.preview')
await mkdir(dir, { recursive: true })
await writeFile(path.join(dir, 'cards.json'), JSON.stringify(out))
console.log(`${out.cards.length}개 카드 → data/.preview/cards.json (커밋되지 않음)`)
for (const c of out.cards) console.log(`  ${c.chart.kind.padEnd(12)} ${c.title}`)
