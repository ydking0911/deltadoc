// 넣기 화면의 파일 읽기. 수치 파일은 셀 단위로 읽고(셀 주소 유지), 머리 행과 기간은 readNumbers 가 찾는다.
/// <reference types="vite/client" />
import { csvCells } from '../src/adapters/csv/parse-csv'
import { loadCells, type Sheet } from '../src/adapters/xlsx/read-cells'
import { readNumbers, type BreakdownRule } from '../src/core/read-numbers'
import breakdowns from '../config/breakdowns.json'
import hanbitUrl from '../fixtures/numbers/hanbit.xlsx?url'
import q3Report from '../fixtures/hwpx/q3-report.source.md?raw'
import nuriUrl from '../fixtures/numbers/nuri.xlsx?url'
import nuriQ3 from '../fixtures/hwpx/nuri-q3.source.md?raw'
import { exampleMemo } from './run'

export interface Numbers {
  name: string
  sheet: Sheet
  read: ReturnType<typeof readNumbers>
}

const rules = breakdowns.rules as BreakdownRule[]

/** 시트가 여럿이면 기간 머리를 찾은 첫 시트를 쓴다 */
export async function loadNumbers(name: string, data: ArrayBuffer): Promise<Numbers> {
  const sheets = /\.csv$/i.test(name) ? [csvCells(new TextDecoder().decode(data), name)] : await loadCells(data)
  const errors: string[] = []
  for (const sheet of sheets) {
    try {
      return { name, sheet, read: readNumbers(sheet, rules) }
    } catch (e) {
      errors.push(`${sheet.name}: ${(e as Error).message}`)
    }
  }
  throw new Error(errors.join(' / ') || '시트가 없습니다')
}

const nuriMemo =
  '연말 기획전으로 온라인몰 거래액이 1조 5,750억원까지 늘었다. 광고는 연말 성수기로 전분기보다 늘었지만 내수 부진으로 전년보다는 줄었다. ' +
  '결제는 10월 대형 가맹점 1곳 계약이 끝나 전분기보다 줄었다. 마케팅비는 연말 프로모션을 크게 해서 늘었다. 지난해 4분기에는 기타비용에 영업권 손상차손 170억원이 있었다.'

/** 한빛: 표 하나와 문장 두 줄(처음 만든 합성 샘플). 누리: 실제 분기 IR 형식(부문, YoY·QoQ, 비용 분해, 주요 지표) */
export const samples = [
  {
    label: '한빛 · 간단',
    numbers: async () => loadNumbers('hanbit.xlsx', await (await fetch(hanbitUrl)).arrayBuffer()),
    report: { name: 'q3-report.md', text: q3Report },
    memo: exampleMemo,
  },
  {
    label: '누리 · IR 형식',
    numbers: async () => loadNumbers('nuri.xlsx', await (await fetch(nuriUrl)).arrayBuffer()),
    report: { name: 'nuri-q3.md', text: nuriQ3 },
    memo: nuriMemo,
  },
]
