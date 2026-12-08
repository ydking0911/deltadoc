// 수치 CSV를 엑셀과 같은 셀 단위로 읽는다. 셀 주소(B12)를 붙여 원본 위치를 엑셀과 같은 모양으로 둔다.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Sheet } from '../xlsx/read-cells'
import { csvCells } from './parse-csv.ts'

export { colName, splitCsvLine } from './parse-csv.ts'

export async function readCsvCells(file: string): Promise<Sheet> {
  return csvCells(await readFile(file, 'utf8'), path.basename(file))
}
