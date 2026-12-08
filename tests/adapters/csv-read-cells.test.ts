import { describe, expect, it } from 'vitest'
import { colName, splitCsvLine } from '../../src/adapters/csv/read-cells'

describe('csv 읽기', () => {
  it('따옴표 안의 쉼표와 따옴표 두 개를 처리한다', () => {
    expect(splitCsvLine('매출액,"1,234","a""b",')).toEqual(['매출액', '1,234', 'a"b', ''])
  })

  it('열 번호를 엑셀 열 이름으로 바꾼다', () => {
    expect([1, 2, 26, 27, 52, 53].map(colName)).toEqual(['A', 'B', 'Z', 'AA', 'AZ', 'BA'])
  })
})
