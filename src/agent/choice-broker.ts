// 실행기의 ask와 화면의 응답을 잇는다. 메인 프로세스가 IPC 응답을 answer로 넘긴다.
import type { ChoiceAnswer, ChoiceRequest } from '../shared/choices'

export function createChoiceBroker() {
  const pending = new Map<string, (answer: ChoiceAnswer) => void>()
  return {
    ask(request: ChoiceRequest): Promise<ChoiceAnswer> {
      return new Promise((resolve) => pending.set(request.id, resolve))
    },
    /** 기다리는 요청이 없으면 false. 답의 내용은 실행기가 검사한다 */
    answer(answer: ChoiceAnswer): boolean {
      const resolve = pending.get(answer.requestId)
      if (!resolve) return false
      pending.delete(answer.requestId)
      resolve(answer)
      return true
    },
  }
}
