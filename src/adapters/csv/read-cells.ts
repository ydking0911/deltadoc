// 수치 CSV를 엑셀과 같은 셀 단위로 읽는다. 셀 주소(B12)를 붙여 원본 위치를 엑셀과 같은 모양으로 둔다.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Cell, Sheet } from '../xlsx/read-cells'

export async function readCsvCells(file: string): Promise<Sheet> {
  const text = (await readFile(file, 'utf8')).replace(/^﻿/, '')
  const cells: Cell[] = []
  text.split(/\r?\n/).forEach((line, r) => {
    splitCsvLine(line).forEach((t, c) => {
      if (t !== '') cells.push({ address: `${colName(c + 1)}${r + 1}`, row: r + 1, col: c + 1, text: t })
    })
  })
  return { name: path.basename(file), cells }
}

/** 따옴표로 싼 칸("1,234")과 따옴표 두 개("")를 처리한다 */
export function splitCsvLine(line: string): string[] {
  const out: string[] = []
  let cur = ''
  let quoted = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!
    if (quoted && ch === '"' && line[i + 1] === '"') (cur += '"'), i++
    else if (ch === '"') quoted = !quoted
    else if (ch === ',' && !quoted) out.push(cur), (cur = '')
    else cur += ch
  }
  out.push(cur)
  return out
}

/** 1 → A, 27 → AA */
export function colName(n: number): string {
  let s = ''
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}
