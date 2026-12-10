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

/**
 * 사용자가 다시 봐야 하는 지난 분기 글 한 줄 (글머리표·각주의 설명). 원인은 지난 분기 것이라 코드가 고치지 않는다.
 * draft: 방향이 적힌 증감률("(YoY) 구독 +17%")만 이번 분기로 바꾼 초안. stale: 남은 지난 값 (있으면 그대로 둘 수 없다)
 * basis: 사용자가 고쳐 쓴 글의 숫자를 대조할 근거 (이번 기간 계산 결과, 메모)
 */
export interface OldLine {
  location: string
  before: string
  draft: string
  stale: string[]
  basis: string[]
}
