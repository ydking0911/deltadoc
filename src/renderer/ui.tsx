// 세 화면이 같이 쓰는 틀과 작은 부품. 모양은 theme.css 에 있다.
import type { CSSProperties, ReactNode } from 'react'
import type { AgentName } from '../shared/agent-events'

/** 에이전트의 색과 이름. '나'는 사용자다 */
export const AGENTS: Record<AgentName | 'me', { color: string; name: string }> = {
  editor: { color: '#b48cff', name: '편집장' },
  find: { color: '#5b9dff', name: '수치 찾기' },
  calc: { color: '#2dd4a7', name: '계산' },
  review: { color: '#ff8a4c', name: '검수' },
  edit: { color: '#f07aa8', name: '문서 고치기' },
  me: { color: '#ececee', name: '나' },
}

/** 로고 (resources/logo.svg 와 같은 모양). 색은 글자색이 아니라 로고 파랑으로 고정한다 */
export function Logo({ size = 16 }: { size?: number }) {
  return (
    <svg className="logo" viewBox="0 0 2000 1969" width={size} height={size} aria-hidden="true">
      <path fill="#378ADD" fillRule="evenodd" d="M0 1969L277 1488V739.3A739.8 739.8 0 0 1 988.2 0H1385V594H1862L1446 0L2000 594V1969Z M131 1906.5L769.5 800.4L1408 1906.5Z M485.8 1783.5L769.5 1292.2L1053.2 1783.5Z" />
    </svg>
  )
}

/** CSS 변수 --c 로 색을 넘긴다 */
export const tint = (color: string) => ({ '--c': color }) as CSSProperties

const PHASES = ['넣기', '고르기', '저장']

/** 창 위쪽 줄(끌어서 창을 옮기는 자리)과 지금 단계. phase: 0 넣기, 1 고르기, 2 저장 */
export function Shell({ phase, right, children }: { phase: number; right?: ReactNode; children: ReactNode }) {
  return (
    <div className="app">
      <header className="titlebar">
        <span className="brand">
          <Logo />
          deltadoc
        </span>
        <ol className="phases">
          {PHASES.map((name, i) => (
            <li key={name} className="phase" data-state={i === phase ? 'on' : i < phase ? 'done' : 'todo'} aria-current={i === phase ? 'step' : undefined}>
              {name}
            </li>
          ))}
        </ol>
        {right && <div className="titlebar-right">{right}</div>}
      </header>
      {children}
    </div>
  )
}
