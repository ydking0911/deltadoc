// 넣기 화면의 합성 샘플. 한빛: 표 하나와 문장 두 줄(처음 만든 합성 샘플). 누리: 실제 분기 IR 형식(부문, YoY·QoQ, 비용 분해, 주요 지표)
export const sampleList = [
  { id: 'hanbit', label: '한빛 · 간단' },
  { id: 'nuri', label: '누리 · IR 형식' },
] as const

export type SampleId = (typeof sampleList)[number]['id']

export const nuriMemo =
  '연말 기획전으로 온라인몰 거래액이 1조 5,750억원까지 늘었다. 광고는 연말 성수기로 전분기보다 늘었지만 내수 부진으로 전년보다는 줄었다. ' +
  '결제는 10월 대형 가맹점 1곳 계약이 끝나 전분기보다 줄었다. 마케팅비는 연말 프로모션을 크게 해서 늘었다. 지난해 4분기에는 기타비용에 영업권 손상차손 170억원이 있었다.'
