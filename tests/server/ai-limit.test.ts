import { describe, expect, it } from 'vitest'
import { createAiLimit } from '../../server/ai-limit'

const HOUR = 60 * 60 * 1000

function setup(config = { perHour: 2, perDay: 3, callsPerRun: 2, runMinutes: 30 }) {
  let t = 0
  let n = 0
  const limit = createAiLimit(config, () => t, () => `t${++n}`)
  return { limit, advance: (ms: number) => (t += ms), now: () => t }
}

describe('createAiLimit', () => {
  it('시간당 한도까지는 표를 주고, 넘으면 가장 오래된 실행이 한 시간 지나는 시각을 알려 준다', () => {
    const { limit, advance } = setup()
    expect(limit.start()).toEqual({ ticket: 't1', remaining: 1 })
    advance(10 * 60 * 1000)
    expect(limit.start()).toEqual({ ticket: 't2', remaining: 0 })
    expect(limit.start()).toEqual({ limited: true, resetsAt: HOUR })
    advance(HOUR - 10 * 60 * 1000)
    expect(limit.start()).toEqual({ ticket: 't3', remaining: 0 })
  })

  it('하루 한도를 다 쓰면 시간이 지나도 하루가 지날 때까지 막는다', () => {
    const { limit, advance } = setup()
    limit.start()
    limit.start()
    advance(2 * HOUR)
    limit.start()
    advance(2 * HOUR)
    expect(limit.status()).toMatchObject({ remaining: 0, resetsAt: 24 * HOUR })
    expect('limited' in limit.start()).toBe(true)
    advance(20 * HOUR)
    expect(limit.status().remaining).toBe(2) // 처음 두 실행이 하루를 넘겨 빠지고, 2시간째 실행 하나가 남는다
  })

  it('표 하나로 부를 수 있는 호출 수를 넘으면 spent, 모르는 표나 시간이 지난 표는 unknown이다', () => {
    const { limit, advance } = setup()
    const r = limit.start()
    if (!('ticket' in r)) throw new Error('표를 받지 못함')
    expect(limit.use(r.ticket)).toBe('ok')
    expect(limit.use(r.ticket)).toBe('ok')
    expect(limit.use(r.ticket)).toBe('spent')
    expect(limit.use('없는 표')).toBe('unknown')
    const s = limit.start()
    if (!('ticket' in s)) throw new Error('표를 받지 못함')
    advance(30 * 60 * 1000)
    expect(limit.use(s.ticket)).toBe('unknown')
  })
})
