// 웹 데모의 브라우저와 데모 서버 사이의 계약 (server/app.ts, demo/ai.ts).
// 키와 지시문은 서버에만 있다. 브라우저는 LLM 네 곳(기획서 v0.2 7절)에 줄 자료만 보내고, 서버는 정해진 형식으로만 답한다.
import { z } from 'zod'

export const AI_API = '/api/ai'
/** 실행 하나의 표. POST /api/ai/runs 가 주고, 네 곳을 부를 때 이 머리글에 넣는다 */
export const AI_RUN_HEADER = 'x-ai-run'

export const aiPlaces = ['pairs', 'interpretations', 'sources', 'polish'] as const
export type AiPlace = (typeof aiPlaces)[number]

const name = z.string().max(200)
const text = z.string().max(4000)
const card = z.object({ id: name, title: z.string().max(500) })

/** 곳마다 받는 자료. 크기는 누리(해석 요청 약 5만 자)가 넉넉히 들어가게 잡았다 */
export const aiRequests = {
  pairs: z.object({ numberItems: z.array(name).max(500), reportItems: z.array(name).max(500) }),
  interpretations: z.object({
    cards: z.array(card).max(200),
    calc: z.array(z.object({ id: z.string().max(300), value: z.number().finite(), unit: z.string().max(20) })).max(3000),
  }),
  sources: z.object({
    cards: z.array(card).max(200),
    paragraphs: z.array(z.object({ file: z.enum(['numbers', 'lastReport', 'memo']), at: z.string().max(50), text })).max(500),
  }),
  polish: z.object({ chosen: z.array(text).max(10), lastParagraph: text }),
} satisfies Record<AiPlace, z.ZodType>

export type AiRequest<P extends AiPlace> = z.infer<(typeof aiRequests)[P]>

const sourceCandidate = z.object({ kind: z.enum(['cause', 'outlook']), label: z.string(), paragraphs: z.array(z.string()) })

/** 곳마다 돌려주는 답 ({ result }) */
export const aiResults = {
  pairs: z.array(z.object({ numbers: z.string(), report: z.string() })),
  interpretations: z.record(z.string(), z.array(z.object({ label: z.string(), basis: z.array(z.string()) }))),
  sources: z.record(z.string(), z.array(sourceCandidate)),
  polish: z.string(),
} satisfies Record<AiPlace, z.ZodType>

export type AiResult<P extends AiPlace> = z.infer<(typeof aiResults)[P]>

/** GET /api/ai. 돈은 모든 방문자를 합친 오늘(한국 시간) 사용액과 하루 예산(달러), resetsAt은 예산을 다 썼을 때 다시 열리는 시각(ms) */
export interface AiStatus {
  enabled: boolean
  provider: 'openai' | 'claude' | null
  spentUsd: number
  budgetUsd: number
  remainingUsd: number
  resetsAt: number | null
}
