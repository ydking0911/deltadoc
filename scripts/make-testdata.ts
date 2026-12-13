// testdata 사례를 만든다 (한 번만 돌린다). 실제 자료(카카오)가 있어 이 폴더는 커밋하지 않는다.
// 실행: node scripts/make-testdata.ts (data/ 의 실제 자료가 있어야 카카오 사례가 만들어진다)
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { markdownToHwpx } from 'kordoc'
import { loadCells } from '../src/adapters/xlsx/read-cells.ts'
import { exampleMemo } from '../src/adapters/llm/replay-sources.ts'
import { nuriMemo } from '../src/shared/samples.ts'

/** 엑셀 첫 시트를 보이는 글자 그대로 CSV로 */
async function toCsv(xlsx: string, out: string) {
  const buf = await readFile(xlsx)
  const [sheet] = await loadCells(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer)
  const rows: string[][] = []
  for (const c of sheet!.cells) ((rows[c.row - 1] ??= [])[c.col - 1] = c.text)
  const q = (t = '') => (/[",\n]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t)
  await writeFile(out, `${Array.from(rows, (r) => Array.from(r ?? [], q).join(',')).join('\n')}\n`)
}

const dir = async (name: string) => (await mkdir(`testdata/${name}`, { recursive: true }), `testdata/${name}`)

const kakao = await dir('카카오-2Q24')
await toCsv('data/카카오/데모/카카오_실적_2Q23-3Q24.xlsx', `${kakao}/numbers.csv`)
await copyFile('data/카카오/데모/카카오_2Q24_IR.docx', `${kakao}/report.docx`)

const hanbit = await dir('한빛-3Q')
await toCsv('fixtures/numbers/hanbit.xlsx', `${hanbit}/numbers.csv`)
await copyFile('fixtures/hwpx/q3-report.hwpx', `${hanbit}/report.hwpx`)
await copyFile('fixtures/hwpx/q4-report.edited.md', `${hanbit}/expected.md`)
await writeFile(`${hanbit}/memo.md`, exampleMemo)

const nuri = await dir('누리-3Q')
await toCsv('fixtures/numbers/nuri.xlsx', `${nuri}/numbers.csv`)
await writeFile(`${nuri}/report.hwpx`, Buffer.from(await markdownToHwpx(await readFile('fixtures/hwpx/nuri-q3.source.md', 'utf8'))))
await copyFile('fixtures/hwpx/nuri-q4.expected.md', `${nuri}/expected.md`)
await writeFile(`${nuri}/memo.md`, nuriMemo)
console.log('testdata 만듦')
