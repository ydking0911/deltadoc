// 합성 수치 파일(가상기업 한빛)을 만든다. 기획서 v0.2 8.2절: 카카오 xlsx와 같은 배치, 2개 연도 + 4개 분기, 5절의 패턴이 하나 이상씩 걸리게.
// 2~4분기 영업수익·영업비용·영업이익은 합성 보고서(fixtures/hwpx)와 같은 값이다. 실행: node fixtures/numbers/make-hanbit.ts
import path from 'node:path'
import ExcelJS from 'exceljs'

// [항목, 2023, 1Q, 2Q, 3Q, 4Q]. 2024 연간은 분기 합. 합계 항목은 아래에서 계산한다
const base: [string, number, number[]][] = [
  ['영업수익', 1_850_000, [510_000, 542_300, 520_100, 529_500]],
  ['인건비', 590_000, [151_500, 151_000, 152_000, 152_500]], // 4Q 변동 없음
  ['마케팅비', 250_000, [60_000, 75_000, 58_000, 80_000]], // 4Q 급증
  ['기타영업비용', 860_000, [258_500, 277_900, 272_400, 273_700]],
  ['기타수익', 18_000, [5_000, 4_000, 6_000, 5_500]],
  ['기타비용', 14_000, [3_000, 3_500, 4_000, 45_000]], // 3분기 연속 증가, 4Q 급증 → 세전·순이익 적자 전환
  ['법인세비용', 34_000, [9_000, 8_500, 8_700, 1_000]],
]
const v = Object.fromEntries(base.map(([k, y, q]) => [k, [y, ...q]]))
const op = (f: (i: number) => number) => [0, 1, 2, 3, 4].map(f)
v['영업비용'] = op((i) => v['인건비']![i]! + v['마케팅비']![i]! + v['기타영업비용']![i]!)
v['영업이익'] = op((i) => v['영업수익']![i]! - v['영업비용']![i]!)
v['법인세비용차감전순이익'] = op((i) => v['영업이익']![i]! + v['기타수익']![i]! - v['기타비용']![i]!)
v['당기순이익(손실)'] = op((i) => v['법인세비용차감전순이익']![i]! - v['법인세비용']![i]!)

const order = ['영업수익', '영업비용', '인건비', '마케팅비', '기타영업비용', '영업이익', '기타수익', '기타비용', '법인세비용차감전순이익', '법인세비용', '당기순이익(손실)']

const wb = new ExcelJS.Workbook()
const ws = wb.addWorksheet('손익계산서')
ws.addRow(['손익계산서 (단위: 백만원, 합성 데이터, 가상기업 한빛)'])
ws.addRow(['항목', '2023', '2024', '', '', '1Q24', '2Q24', '3Q24', '4Q24'])
for (const name of order) {
  const [y23, ...q] = v[name]!
  ws.addRow([name, y23, q.reduce((a, b) => a + b, 0), null, null, ...q])
}
ws.getColumn(1).width = 24
for (const c of [2, 3, 6, 7, 8, 9]) ws.getColumn(c).numFmt = '#,##0'
await wb.xlsx.writeFile(path.join(import.meta.dirname, 'hanbit.xlsx'))
