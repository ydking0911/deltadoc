// CSV 글자 → 셀. 파일을 읽지 않으므로 화면(브라우저)에서도 쓴다.
import type { Cell, Sheet } from '../xlsx/read-cells'

export function csvCells(text: string, name: string): Sheet {
  const cells: Cell[] = []
  text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach((line, r) => {
    splitCsvLine(line).forEach((t, c) => {
      if (t !== '') cells.push({ address: `${colName(c + 1)}${r + 1}`, row: r + 1, col: c + 1, text: t })
    })
  })
  return { name, cells }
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
