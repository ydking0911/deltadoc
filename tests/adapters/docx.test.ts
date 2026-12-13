import JSZip from 'jszip'
import { describe, expect, it } from 'vitest'
import { patchDocxBytes, readDocx, readDocxForm } from '../../src/adapters/docx/docx'
import type { ChangeLine } from '../../src/shared/changes'

// 작은 합성 DOCX: 굵은 제목, 런이 둘로 나뉜 한 줄 수치, 숫자 표, 막대 차트 하나
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"'
const cell = (t: string) => `<w:tc><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc>`
const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>
<w:p><w:r><w:rPr><w:b/><w:sz w:val="36"/></w:rPr><w:t>매출 구성</w:t></w:r></w:p>
<w:p><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">3Q24 </w:t></w:r><w:r><w:rPr><w:color w:val="FF0000"/></w:rPr><w:t>+9% YoY</w:t></w:r></w:p>
<w:tbl><w:tblPr/><w:tblGrid><w:gridCol/><w:gridCol/></w:tblGrid>
<w:tr>${cell('항목')}${cell('3Q24')}</w:tr><w:tr>${cell('매출')}${cell('100')}</w:tr><w:tr>${cell('이익')}${cell('20')}</w:tr></w:tbl>
<w:p><w:r><w:drawing><wp:inline><wp:docPr id="1" name="차트 1"/><a:graphic><a:graphicData><c:chart r:id="rId9"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>
<w:sectPr/></w:body></w:document>`
const pt = (i: number, v: string) => `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`
const chart = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart><c:plotArea>
<c:barChart><c:barDir val="col"/><c:ser><c:idx val="0"/><c:tx><c:strRef><c:strCache><c:ptCount val="1"/>${pt(0, '매출')}</c:strCache></c:strRef></c:tx>
<c:cat><c:strRef><c:strCache><c:ptCount val="2"/>${pt(0, '2Q24')}${pt(1, '3Q24')}</c:strCache></c:strRef></c:cat>
<c:val><c:numRef><c:numCache><c:ptCount val="2"/>${pt(0, '90')}${pt(1, '100')}</c:numCache></c:numRef></c:val></c:ser>
<c:axId val="1"/><c:axId val="2"/></c:barChart><c:catAx><c:axId val="1"/></c:catAx><c:valAx><c:axId val="2"/></c:valAx></c:plotArea></c:chart></c:chartSpace>`

async function sample(): Promise<Uint8Array> {
  const z = new JSZip()
  z.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>', { createFolders: false })
  z.file('word/document.xml', doc, { createFolders: false })
  z.file('word/_rels/document.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart" Target="charts/chart1.xml"/></Relationships>', { createFolders: false })
  z.file('word/charts/chart1.xml', chart, { createFolders: false })
  return z.generateAsync({ type: 'uint8array' })
}
const line = (location: string, before: string, after: string): ChangeLine => ({ location, before, after, basis: [], choiceIds: [] })

describe('DOCX 읽기', () => {
  it('굵은 짧은 문단은 제목, 숫자 표는 마크다운 표, 차트는 머리 + 데이터 표', async () => {
    const md = await readDocx(await sample())
    expect(md.split('\n\n')).toEqual([
      '# 매출 구성',
      '3Q24 +9% YoY',
      '| 항목 | 3Q24 |\n| --- | --- |\n| 매출 | 100 |\n| 이익 | 20 |',
      '**차트 (세로 막대형)**',
      '| 항목 | 매출 |\n| --- | --- |\n| 2Q24 | 90 |\n| 3Q24 | 100 |',
    ])
  })
})

describe('DOCX 쓰기', () => {
  it('글·표 칸·차트 값을 제자리에서 바꾸고, 바뀐 글자만 그 런에서 바꿔 양식을 지킨다', async () => {
    const { data, skipped } = await patchDocxBytes(await sample(), [
      line('b1', '3Q24 +9% YoY', '4Q24 +12% YoY'),
      line('b2:r2:c1', '100', '110'), // r0 머리, r1 구분 행, r2 첫 데이터 행
      line('b4:r2:c0', '2Q24', '3Q24'),
      line('b4:r3:c0', '3Q24', '4Q24'),
      line('b4:r2:c1', '90', '100'),
      line('b4:r3:c1', '100', '120'),
    ])
    expect(skipped).toEqual([])
    expect((await readDocx(data)).split('\n\n').slice(1)).toEqual([
      '4Q24 +12% YoY',
      '| 항목 | 3Q24 |\n| --- | --- |\n| 매출 | 110 |\n| 이익 | 20 |',
      '**차트 (세로 막대형)**',
      '| 항목 | 매출 |\n| --- | --- |\n| 3Q24 | 100 |\n| 4Q24 | 120 |',
    ])
    const xml = await (await JSZip.loadAsync(data)).file('word/document.xml')!.async('string')
    expect(xml).toContain('<w:color w:val="FF0000"/></w:rPr><w:t xml:space="preserve">% YoY</w:t>') // 빨간 런은 안 바뀐 뒷글자를 그대로 가진다
  })

  it('빈 글이면 문단을 지우고, 뒤에 새 문단과 같은 모양의 새 차트를 넣는다', async () => {
    const spec = { kind: 'bar', title: '이익', series: [{ name: '이익', unit: '억원', points: [{ label: '3Q24', value: 20 }, { label: '4Q24', value: 25 }] }] }
    const { data, skipped } = await patchDocxBytes(await sample(), [
      line('b1', '3Q24 +9% YoY', ''),
      line('b0+이익#보여주기', '', `이익은 25억원입니다.\n\n\`\`\`chart\n${JSON.stringify(spec)}\n\`\`\``),
    ])
    expect(skipped).toEqual([])
    const blocks = (await readDocx(data)).split('\n\n')
    expect(blocks.slice(0, 4)).toEqual(['# 매출 구성', '이익은 25억원입니다.', '**차트 (세로 막대형)**', '| 항목 | 이익 |\n| --- | --- |\n| 3Q24 | 20 |\n| 4Q24 | 25 |'])
    const z = await JSZip.loadAsync(data)
    expect(Object.keys(z.files).filter((f) => f.endsWith('/'))).toEqual([]) // 폴더 항목을 만들지 않는다
    expect(await z.file('[Content_Types].xml')!.async('string')).toContain('/word/charts/chart2.xml')
  })
})

describe('DOCX 양식', () => {
  it('쪽 크기·머리글·차트 크기를 읽고, 머리글의 지난 기간 이름을 바꾼다', async () => {
    const z = await JSZip.loadAsync(await sample())
    const page = '<w:sectPr><w:headerReference w:type="default" r:id="rIdH"/><w:pgSz w:w="19200" w:h="10800" w:orient="landscape"/><w:pgMar w:top="900" w:right="900" w:bottom="700" w:left="900"/></w:sectPr>'
    z.file('word/document.xml', doc.replace('<w:sectPr/>', page).replace('<wp:inline>', '<wp:inline><wp:extent cx="4762500" cy="1841500"/>'), { createFolders: false })
    z.file('word/header1.xml', `<?xml version="1.0"?><w:hdr ${W}><w:p><w:r><w:t>2Q24 Earnings Release</w:t></w:r></w:p></w:hdr>`, { createFolders: false })
    const data = await z.generateAsync({ type: 'uint8array' })
    const form = await readDocxForm(data)
    expect(form).toMatchObject({ unit: '쪽', pages: 1, page: { w: 19200, h: 10800, landscape: true }, header: ['2Q24 Earnings Release'] })
    expect(form.slots.find((s) => s.kind === 'chart')).toMatchObject({ width: 17400, size: { cx: 4762500, cy: 1841500 } })
    const patched = await patchDocxBytes(data, [], (t) => t.replace('2Q24', '3Q24'))
    expect((await readDocxForm(patched.data)).header).toEqual(['3Q24 Earnings Release'])
  })
})
