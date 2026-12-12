// 웹 데모의 AI 하루 예산. 모든 방문자를 합쳐 하루(한국 시간) 쓴 돈을 쌓고, 예산에 닿으면 새 실행과 호출을 막는다.
// 돈은 호출마다 받은 토큰 수 × 모델 단가(config/llm.json)로 계산한다. 이미 보낸 호출은 끊지 않으므로 동시에 돌던 호출만큼 조금 넘을 수 있다.
// 실행 하나는 표(ticket)를 받고, 표마다 호출 수와 쓸 수 있는 시간에도 상한이 있다(표 하나로 끝없이 부르지 못하게).
const HOUR = 60 * 60 * 1000
const KST = 9 * HOUR

export interface AiBudgetConfig {
  /** 하루 예산(달러) */
  usdPerDay: number
  /** 실행 하나가 부를 수 있는 LLM 호출 수 (누리 한 번이 약 30번) */
  callsPerRun: number
  /** 표를 쓸 수 있는 시간(분). 사용자가 카드를 고르는 동안에도 다듬기를 부르므로 넉넉히 둔다 */
  runMinutes: number
}

/** 파일에 남기는 것: 어느 날(한국 시간)에 얼마를 썼는지 */
export interface BudgetState {
  day: string
  spentUsd: number
}

export interface BudgetStore {
  load(): BudgetState | undefined
  save(state: BudgetState): void
}

export type StartResult = { ticket: string } | { limited: true; resetsAt: number }
export type UseResult = 'ok' | 'unknown' | 'too_many' | 'over_budget'

/** 한국 시간 날짜 (YYYY-MM-DD) */
export const kstDay = (t: number) => new Date(t + KST).toISOString().slice(0, 10)
/** 다음 한국 시간 자정 (ms) */
export const nextKstMidnight = (t: number) => Date.parse(`${kstDay(t)}T00:00:00Z`) - KST + 24 * HOUR

export function createAiBudget(
  config: AiBudgetConfig,
  { now = Date.now, newTicket = () => crypto.randomUUID(), store }: { now?: () => number; newTicket?: () => string; store?: BudgetStore } = {},
) {
  let state: BudgetState = store?.load() ?? { day: kstDay(now()), spentUsd: 0 }
  const runs = new Map<string, { expires: number; calls: number }>()

  /** 날이 바뀌었으면 처음부터 센다 */
  const today = (t: number) => {
    const day = kstDay(t)
    if (state.day !== day) state = { day, spentUsd: 0 }
    return state
  }

  function status() {
    const t = now()
    const s = today(t)
    const remainingUsd = Math.max(0, config.usdPerDay - s.spentUsd)
    return { spentUsd: s.spentUsd, budgetUsd: config.usdPerDay, remainingUsd, resetsAt: remainingUsd > 0 ? null : nextKstMidnight(t) }
  }

  return {
    status,
    /** 실행 하나를 시작한다. 예산이 남았으면 표를 준다 */
    start(): StartResult {
      const s = status()
      if (s.remainingUsd <= 0) return { limited: true, resetsAt: s.resetsAt ?? nextKstMidnight(now()) }
      const ticket = newTicket()
      runs.set(ticket, { expires: now() + config.runMinutes * 60 * 1000, calls: 0 })
      return { ticket }
    },
    /** 표로 호출 하나를 쓴다 */
    use(ticket: string): UseResult {
      const t = now()
      for (const [id, r] of runs) if (r.expires <= t) runs.delete(id)
      const run = runs.get(ticket)
      if (!run) return 'unknown'
      if (run.calls >= config.callsPerRun) return 'too_many'
      if (status().remainingUsd <= 0) return 'over_budget'
      run.calls++
      return 'ok'
    },
    /** 호출이 끝나고 쓴 돈을 더한다 */
    record(usd: number) {
      if (!(usd > 0)) return
      const s = today(now())
      state = { day: s.day, spentUsd: s.spentUsd + usd }
      store?.save(state)
    },
  }
}

export type AiBudget = ReturnType<typeof createAiBudget>

/** 받은 토큰 수로 달러를 계산한다. price는 100만 토큰당 달러 */
export const usdOf = (tokens: { input: number; output: number }, price: { input: number; output: number }) =>
  (tokens.input * price.input + tokens.output * price.output) / 1_000_000
