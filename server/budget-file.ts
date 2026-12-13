// 하루 사용액을 파일 하나에 남긴다. 컨테이너를 다시 만들어도(배포) 그날 쓴 돈을 잊지 않게 Docker 볼륨(/data)에 둔다.
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import type { BudgetState, BudgetStore } from './ai-limit.ts'

export function budgetFile(path: string, warn: (m: string) => void = console.warn): BudgetStore {
  return {
    load() {
      try {
        const s = JSON.parse(readFileSync(path, 'utf8')) as Partial<BudgetState>
        return typeof s.day === 'string' && typeof s.spentUsd === 'number' ? { day: s.day, spentUsd: s.spentUsd } : undefined
      } catch {
        return undefined // 처음이거나 읽을 수 없으면 0부터
      }
    },
    save(state) {
      try {
        // 쓰다가 꺼져도 반쯤 쓴 파일이 남지 않게 옆에 쓰고 바꿔 끼운다
        writeFileSync(`${path}.tmp`, JSON.stringify(state))
        renameSync(`${path}.tmp`, path)
      } catch (e) {
        warn(`[demo] 사용액을 파일에 남기지 못했습니다: ${(e as Error).message}`)
      }
    },
  }
}
