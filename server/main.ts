// 웹 데모 서버의 시작점. 키는 환경 변수(OPENAI_API_KEY 또는 ANTHROPIC_API_KEY)로만 받는다.
// 서버에서는 docker run --env-file 로, 개발 중에는 저장소 루트의 .env.local, .env 에서 읽는다. 실행: npm run demo:server
import Anthropic from '@anthropic-ai/sdk'
import { serve } from '@hono/node-server'
import OpenAI from 'openai'
import { claudeLlm } from '../src/adapters/llm/claude.ts'
import { openaiLlm } from '../src/adapters/llm/openai.ts'
import llmConfig from '../config/llm.json' with { type: 'json' }
import { createAiBudget } from './ai-limit.ts'
import { budgetFile } from './budget-file.ts'
import { createApp, type AppOptions } from './app.ts'

for (const file of ['.env.local', '.env']) {
  try {
    process.loadEnvFile(file)
  } catch {
    // 파일이 없으면 그냥 넘어간다
  }
}

const env = (name: string, fallback: number) => {
  const v = Number(process.env[name])
  return Number.isFinite(v) && v >= 0 ? v : fallback
}

// 호출 하나가 오래 걸려도 1분 반이면 끊고 빈 답으로 이어 간다 (places.ts)
const client = { timeout: 90_000, maxRetries: 1 }
function llm(): AppOptions['llm'] {
  if (process.env.OPENAI_API_KEY) {
    const openai = new OpenAI(client)
    return { provider: 'openai', create: () => openaiLlm(openai), price: llmConfig.openai.price }
  }
  if (process.env.ANTHROPIC_API_KEY) {
    const anthropic = new Anthropic(client)
    return { provider: 'claude', create: () => claudeLlm(anthropic), price: llmConfig.claude.price }
  }
  return undefined
}

const app = createApp({
  llm: llm(),
  budget: createAiBudget(
    {
      usdPerDay: env('DEMO_AI_USD_PER_DAY', 8),
      callsPerRun: env('DEMO_AI_CALLS_PER_RUN', 80),
      runMinutes: env('DEMO_AI_RUN_MINUTES', 60),
    },
    // 하루 사용액을 남길 파일. 없으면 메모리에만 둔다 (서버를 다시 켜면 0부터)
    { store: process.env.DEMO_AI_STATE_FILE ? budgetFile(process.env.DEMO_AI_STATE_FILE) : undefined },
  ),
  publicDir: process.env.DEMO_PUBLIC_DIR ?? 'demo/dist',
})

const port = env('PORT', 8787)
const server = serve({ fetch: app.fetch, port }, () => {
  const ai = process.env.OPENAI_API_KEY ? 'OpenAI' : process.env.ANTHROPIC_API_KEY ? 'Claude' : '꺼짐(키 없음)'
  console.log(`[demo] http://localhost:${port} · AI ${ai}`)
})

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.close(() => process.exit(0)))
