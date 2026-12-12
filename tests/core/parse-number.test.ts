import { expect, it } from 'vitest'
import { parseNumber } from '../../src/core/parse-number'

it('쉼표가 든 글자, 음수, 퍼센트, 회계 괄호를 숫자로 읽고, 빈 칸과 "-"는 값 없음으로 본다', () => {
  expect(parseNumber('7,557,002')).toBe(7_557_002)
  expect(parseNumber('-395,207')).toBe(-395_207)
  expect(parseNumber('4.1%')).toBe(4.1)
  expect(parseNumber('(1,234)')).toBe(-1_234)
  expect(parseNumber('-')).toBeNull()
  expect(parseNumber(' ')).toBeNull()
  expect(parseNumber('영업수익')).toBeNull()
})
