// 셀 글자 → 숫자. 공시 엑셀은 숫자를 "7,557,002" 같은 글자로 담는 경우가 많다.
// 빈 칸과 "-"는 값 없음(null)이다. "(1,234)"는 회계 표기의 음수다.

export function parseNumber(text: string): number | null {
  const t = text.trim().replace(/,/g, '')
  if (t === '' || t === '-') return null
  const negative = /^\(.*\)$/.test(t)
  const n = Number((negative ? t.slice(1, -1) : t).replace(/%$/, ''))
  if (!Number.isFinite(n)) return null
  return negative ? -n : n
}
