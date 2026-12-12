import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { createAiBudget, kstDay, nextKstMidnight, usdOf } from '../../server/ai-limit'
import { budgetFile } from '../../server/budget-file'

const config = { usdPerDay: 8, callsPerRun: 2, runMinutes: 30 }
// 2026-12-12 10:00 KST
const start = Date.parse('2026-12-12T01:00:00Z')

function clock(t = start) {
  let now = t
  let n = 0
  return { now: () => now, set: (v: number) => (now = v), newTicket: () => `t${++n}` }
}

describe('AI 하루 예산', () => {
  it('토큰 수 × 단가로 달러를 계산한다', () => {
    // gpt-5.5: 입력 $5, 출력 $30 (100만 토큰당). 누리 한 번 약 4.3만 입력, 5천 출력
    expect(usdOf({ input: 43_000, output: 5_000 }, { input: 5, output: 30 })).toBeCloseTo(0.365)
  })

  it('쓴 돈을 쌓고, 예산에 닿으면 새 실행과 호출을 막고 한국 시간 자정을 알려준다', () => {
    const c = clock()
    const b = createAiBudget(config, c)
    const r = b.start()
    expect(r).toEqual({ ticket: 't1' })
    expect(b.use('t1')).toBe('ok')
    b.record(5)
    expect(b.status()).toMatchObject({ spentUsd: 5, remainingUsd: 3, resetsAt: null })
    b.record(3.5) // 동시에 돌던 호출만큼 조금 넘을 수 있다
    expect(b.status()).toMatchObject({ remainingUsd: 0, resetsAt: Date.parse('2026-12-12T15:00:00Z') })
    expect(b.start()).toEqual({ limited: true, resetsAt: Date.parse('2026-12-12T15:00:00Z') })
    expect(b.use('t1')).toBe('over_budget')
  })

  it('한국 시간 자정이 지나면 0부터 센다', () => {
    const c = clock()
    const b = createAiBudget(config, c)
    b.record(8)
    expect(b.status().remainingUsd).toBe(0)
    c.set(Date.parse('2026-12-12T14:59:59Z')) // 23:59:59 KST
    expect(b.status().remainingUsd).toBe(0)
    c.set(Date.parse('2026-12-12T15:00:00Z')) // 다음 날 0시 KST
    expect(b.status()).toMatchObject({ spentUsd: 0, remainingUsd: 8 })
    expect(kstDay(Date.parse('2026-12-12T15:00:00Z'))).toBe('2026-12-13')
    expect(nextKstMidnight(Date.parse('2026-12-12T14:00:00Z'))).toBe(Date.parse('2026-12-12T15:00:00Z'))
  })

  it('표 하나의 호출 수와 시간에 상한이 있다', () => {
    const c = clock()
    const b = createAiBudget(config, c)
    b.start()
    expect(b.use('t1')).toBe('ok')
    expect(b.use('t1')).toBe('ok')
    expect(b.use('t1')).toBe('too_many')
    expect(b.use('없음')).toBe('unknown')
    b.start()
    c.set(start + 30 * 60 * 1000)
    expect(b.use('t2')).toBe('unknown')
  })

  it('사용액을 파일에 남겨 서버를 다시 켜도 그날 쓴 돈을 이어 센다', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'deltadoc-budget-')), 'ai-budget.json')
    const c = clock()
    const first = createAiBudget(config, { ...c, store: budgetFile(path) })
    first.record(2.5)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({ day: '2026-12-12', spentUsd: 2.5 })
    const again = createAiBudget(config, { ...c, store: budgetFile(path) })
    expect(again.status().spentUsd).toBe(2.5)
    c.set(start + 24 * 60 * 60 * 1000)
    expect(again.status().spentUsd).toBe(0) // 지난날 파일이면 0부터
  })

  it('파일을 읽거나 쓸 수 없어도 메모리로 이어 간다', () => {
    const warns: string[] = []
    const store = budgetFile('/없는/폴더/ai-budget.json', (m) => warns.push(m))
    const b = createAiBudget(config, { ...clock(), store })
    b.record(1)
    expect(b.status().spentUsd).toBe(1)
    expect(warns[0]).toContain('남기지 못했습니다')
  })
})
