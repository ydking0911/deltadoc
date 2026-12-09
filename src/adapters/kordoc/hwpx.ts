// HWPX 읽기와 제자리 고치기. kordoc 호출은 여기서만 한다 (CONVENTIONS 4절). 메인 프로세스에서만 부른다.
import { parse, patchHwpx } from 'kordoc'

/** kordoc에 넘기는 글은 LF로 맞춘다. CRLF가 섞이면 patchHwpx 검증이 "다름"으로 나온다 (기획서 9.2절) */
const lf = (text: string) => text.replace(/\r\n?/g, '\n')

/** HWPX를 마크다운으로 읽는다 */
export async function readHwpx(bytes: Uint8Array): Promise<string> {
  const result = await parse(Buffer.from(bytes))
  if (!result.success) throw new Error(`보고서를 읽지 못했습니다: ${result.error}`)
  return lf(result.markdown)
}

export interface PatchedHwpx {
  data: Uint8Array
  applied: number
  /** 반영하지 못한 곳과 이유. 비어 있어야 정상이다 */
  skipped: string[]
}

/** 원본 HWPX의 서식을 두고, 고친 마크다운과 달라진 글만 반영한 새 HWPX를 만든다. 원본은 건드리지 않는다 */
export async function patchHwpxBytes(original: Uint8Array, editedMarkdown: string): Promise<PatchedHwpx> {
  const result = await patchHwpx(original, lf(editedMarkdown))
  if (!result.success || !result.data) throw new Error(`보고서에 반영하지 못했습니다: ${result.error ?? '이유를 알 수 없음'}`)
  return {
    data: result.data,
    applied: result.applied,
    skipped: result.skipped.map((s) => JSON.stringify(s)),
  }
}
