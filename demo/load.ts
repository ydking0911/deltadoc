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
import type { SampleFiles } from '../src/shared/ipc'
import type { NumbersFile } from '../src/shared/run'
import { nuriMemo } from '../src/shared/samples'
import { exampleMemo } from './run'

export type Numbers = NumbersFile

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

/** 한빛: 표 하나와 문장 두 줄(처음 만든 합성 샘플). 누리: 실제 분기 IR 형식(부문, YoY·QoQ, 비용 분해, 주요 지표) */
export const samples: { label: string; load(): Promise<SampleFiles> }[] = [
  {
    label: '한빛 · 간단',
    load: async () => ({
      numbers: await loadNumbers('hanbit.xlsx', await (await fetch(hanbitUrl)).arrayBuffer()),
      report: { name: 'q3-report.md', text: q3Report },
      memo: exampleMemo,
    }),
  },
  {
    label: '누리 · IR 형식',
    load: async () => ({
      numbers: await loadNumbers('nuri.xlsx', await (await fetch(nuriUrl)).arrayBuffer()),
      report: { name: 'nuri-q3.md', text: nuriQ3 },
      memo: nuriMemo,
    }),
  },
]
