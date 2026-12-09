// HWPX 읽기와 제자리 고치기 (기획서 v0.2 9.1·9.2절). fixtures/hwpx 의 합성 문서로 실제 kordoc을 돌린다.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { patchHwpxBytes, readHwpx } from '../../src/adapters/kordoc/hwpx'

const fixture = (name: string) => readFile(path.join(import.meta.dirname, '../../fixtures/hwpx', name))

describe('HWPX 어댑터', () => {
  it('3분기 보고서를 마크다운으로 읽으면 표와 문장이 들어 있다', async () => {
    const markdown = await readHwpx(await fixture('q3-report.hwpx'))
    expect(markdown).toContain('| 영업이익 |')
    expect(markdown).not.toContain('\r')
  })

  it('고친 마크다운을 반영한 사본을 다시 읽으면 고친 마크다운과 같다', async () => {
    const original = await fixture('q3-report.hwpx')
    const edited = (await fixture('q4-report.edited.md')).toString('utf8')
    const patched = await patchHwpxBytes(original, edited)
    expect(patched.skipped).toEqual([])
    expect(patched.applied).toBeGreaterThan(0)
    expect((await readHwpx(patched.data)).trim()).toBe(edited.replace(/\r\n?/g, '\n').trim())
  })

  it('고친 마크다운이 CRLF여도 결과는 같다', async () => {
    const original = await fixture('q3-report.hwpx')
    const edited = (await fixture('q4-report.edited.md')).toString('utf8').replace(/\r\n?/g, '\n')
    const fromLf = await patchHwpxBytes(original, edited)
    const fromCrlf = await patchHwpxBytes(original, edited.replace(/\n/g, '\r\n'))
    expect(await readHwpx(fromCrlf.data)).toBe(await readHwpx(fromLf.data))
  })

  it('원본 바이트는 바뀌지 않는다', async () => {
    const original = await fixture('q3-report.hwpx')
    const before = Buffer.from(original)
    await patchHwpxBytes(original, (await fixture('q4-report.edited.md')).toString('utf8'))
    expect(Buffer.compare(original, before)).toBe(0)
  })
})
