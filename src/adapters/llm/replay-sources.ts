// 원인·전망 후보를 내는 곳. 지금은 저장해 둔 예시 응답을 재생한다.
// Claude API 어댑터가 붙으면 이 자리에 들어간다 (기획서 v0.2 7절 "LLM을 쓰는 곳").
import type { SourceCandidate } from '../../core/find-sources.ts'
import savedSources from '../../../fixtures/llm/sources-hanbit.json' with { type: 'json' }

export const exampleMemo: string = savedSources.memo

/** 메모가 저장해 둔 예시와 같을 때만 후보를 낸다. 아니면 후보 없이 사용자가 직접 쓰거나 비운다 */
export const replaySources = (memo: string) =>
  memo.trim() === savedSources.memo ? async () => savedSources.candidates as Record<string, SourceCandidate[]> : undefined
