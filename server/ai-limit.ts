// 웹 데모의 AI 실행 제한. 모든 방문자를 합쳐 시간당·하루 실행 수를 센다(비용 상한).
// 실행 하나는 표(ticket)를 받고, 표마다 호출 수와 쓸 수 있는 시간에도 상한이 있다. 상태는 메모리에만 둔다(서버를 다시 켜면 처음부터 센다).
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

export interface AiLimitConfig {
  perHour: number
  perDay: number
  /** 실행 하나가 부를 수 있는 LLM 호출 수 (누리 한 번이 약 30번) */
  callsPerRun: number
  /** 표를 쓸 수 있는 시간(분). 사용자가 카드를 고르는 동안에도 다듬기를 부르므로 넉넉히 둔다 */
  runMinutes: number
}

export type StartResult = { ticket: string; remaining: number } | { limited: true; resetsAt: number }
export type UseResult = 'ok' | 'unknown' | 'spent'

export function createAiLimit(config: AiLimitConfig, now: () => number = Date.now, newTicket: () => string = () => crypto.randomUUID()) {
  const starts: number[] = []
  const runs = new Map<string, { expires: number; calls: number }>()

  const prune = (t: number) => {
    while (starts.length && starts[0]! <= t - DAY) starts.shift()
    for (const [id, r] of runs) if (r.expires <= t) runs.delete(id)
  }

  function status() {
    const t = now()
    prune(t)
    const inHour = starts.filter((s) => s > t - HOUR)
    const remaining = Math.max(0, Math.min(config.perHour - inHour.length, config.perDay - starts.length))
    let resetsAt: number | null = null
    if (remaining === 0) {
      const byHour = inHour.length >= config.perHour ? inHour[inHour.length - config.perHour]! + HOUR : 0
      const byDay = starts.length >= config.perDay ? starts[starts.length - config.perDay]! + DAY : 0
      resetsAt = Math.max(byHour, byDay)
    }
    return { remaining, perHour: config.perHour, perDay: config.perDay, resetsAt }
  }

  return {
    status,
    /** 실행 하나를 시작한다. 한도 안이면 표를 준다 */
    start(): StartResult {
      const s = status()
      if (s.remaining === 0) return { limited: true, resetsAt: s.resetsAt ?? now() + HOUR }
      const t = now()
      starts.push(t)
      const ticket = newTicket()
      runs.set(ticket, { expires: t + config.runMinutes * 60 * 1000, calls: 0 })
      return { ticket, remaining: s.remaining - 1 }
    },
    /** 표로 호출 하나를 쓴다 */
    use(ticket: string): UseResult {
      const t = now()
      prune(t)
      const run = runs.get(ticket)
      if (!run) return 'unknown'
      if (run.calls >= config.callsPerRun) return 'spent'
      run.calls++
      return 'ok'
    },
  }
}

export type AiLimit = ReturnType<typeof createAiLimit>
