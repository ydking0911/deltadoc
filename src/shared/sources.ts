// 원본 위치. 모든 후보는 이것으로 원본 파일의 칸이나 문단을 가리킨다 (기획서 v0.2 1절, D23).
// 화면은 이 위치로 원본을 열어 강조하고, 사용자는 원본을 보고 판단한다.

export interface SourceRef {
  /** numbers: 수치 파일, lastReport: 지난 분기 보고서, memo: 메모 칸 */
  file: 'numbers' | 'lastReport' | 'memo'
  /** 수치 파일은 '시트!셀' (예: '손익!F12'), 보고서·메모는 문단 번호 (예: 'p7') */
  at: string
  /** 원본에 적힌 그대로의 글 (셀 값 또는 문단) */
  text: string
}
