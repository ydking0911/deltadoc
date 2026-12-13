// 보고서 양식 (②에서 먼저 뽑는다). ④는 이 양식의 칸에 ③을 채워 만들고, 다 만든 뒤 이 양식과 대조한다.
// 형식 어댑터(DOCX 등)가 만든다. 내용(글·숫자)은 분기마다 달라도 되고, 쪽·칸·크기·머리글은 같아야 한다.

export interface FormSlot {
  /** 블록 위치 (readDocx 마크다운의 b{n}) */
  location: string
  kind: 'heading' | 'text' | 'table' | 'chart'
  /** 1부터. DOCX는 명시적 쪽 나눔으로, 쪽을 모르는 형식(HWPX·MD)은 큰 제목으로 나눈 절로 센다 */
  page: number
  /** 칸 너비 (twip). 표 칸 안이면 그 칸, 아니면 본문 너비. 모르면 0 */
  width: number
  /** 차트 크기 (EMU) */
  size?: { cx: number; cy: number }
  /** 블록 마크다운 */
  md: string
}

export interface ReportForm {
  /** page를 세는 단위 */
  unit: '쪽' | '절'
  pages: number
  /** 쪽 크기 (twip). 모르면 없다 */
  page?: { w: number; h: number; landscape: boolean }
  header: string[]
  footer: string[]
  slots: FormSlot[]
}
