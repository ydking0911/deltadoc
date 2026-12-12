// 수정 목록 한 줄 (기획서 v0.2 7절). 1~7단계는 형식을 모르고 이 목록만 다룬다.

export interface ChangeLine {
  /** 보고서 안의 위치 (블록 ID 등, 형식 어댑터가 해석한다) */
  location: string
  before: string
  after: string
  /** 근거: 계산 결과 ID 또는 원인·전망의 출처 문장 */
  basis: string[]
  /** 이 줄을 만든 사용자 선택의 요청 ID. 표 숫자 갱신은 빈 배열이다 */
  choiceIds: string[]
}
