// 수치 엑셀을 셀 단위로 읽는다. 셀 주소를 버리지 않는다 (CONVENTIONS 4절, 기획서 D23).
// kordoc은 표를 마크다운으로 바꾸면서 셀 주소를 잃을 수 있어 수치 파일은 여기서 읽는다.
import ExcelJS from 'exceljs'

export interface Cell {
  address: string // 'I8'
  row: number
  col: number
  text: string // 엑셀에 보이는 그대로의 글자
}

export interface Sheet {
  name: string
  cells: Cell[]
}

export async function readCells(path: string): Promise<Sheet[]> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(path)
  return sheetsOf(workbook)
}

/** 파일 내용(바이트)에서 읽는다. 화면(브라우저)에서 넣은 파일용 */
export async function loadCells(data: ArrayBuffer): Promise<Sheet[]> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(data)
  return sheetsOf(workbook)
}

function sheetsOf(workbook: ExcelJS.Workbook): Sheet[] {
  return workbook.worksheets.map((ws) => {
    const cells: Cell[] = []
    ws.eachRow((row) =>
      row.eachCell((c) => {
        cells.push({ address: c.address, row: Number(c.row), col: Number(c.col), text: c.text })
      }),
    )
    return { name: ws.name, cells }
  })
}
