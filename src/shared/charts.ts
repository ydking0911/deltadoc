// 카드에 붙는 그래프 설정. core가 만들고 화면이 ECharts 설정으로 바꿔 그린다.
// core는 ECharts를 모른다. 이 타입만 안다 (CONVENTIONS 4절).
import type { SourceRef } from './sources'

export type ChartKind =
  | 'bar-compare' // 막대 2개: 지난 vs 이번
  | 'line' // 꺾은선: 분기 추이
  | 'bar-zero' // 0선이 있는 막대: 흑자↔적자
  | 'bar-line' // 막대(왼쪽 축) + 꺾은선(오른쪽 축): 매출과 이익률
  | 'waterfall' // 폭포: 시작값 → 부문별 증감 → 끝값
  | 'pie' // 원: 한 시점의 구성비
  | 'stacked-100' // 100% 누적 막대: 원그래프 조건이 안 맞는 구성비
  | 'season-lines' // 올해·작년 분기별 꺾은선을 겹쳐 그림
  | 'box' // 박스플롯: 값이 많은 분포
  | 'bar' // 막대: 조건이 안 맞을 때의 기본

/** 그래프의 점 하나. 누르면 source가 가리키는 원본이 강조된다 */
export interface ChartPoint {
  label: string
  value: number
  source: SourceRef
}

export interface ChartSeries {
  name: string
  unit: string
  points: ChartPoint[]
  axis?: 'left' | 'right'
}

export interface ChartSpec {
  kind: ChartKind
  title: string
  series: ChartSeries[]
}
