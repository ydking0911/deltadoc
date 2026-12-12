import { describe, expect, it } from 'vitest'
import { llmPlaces, type LlmCall } from '../../src/adapters/llm/places'
import { AI_RUN_HEADER } from '../../src/shared/ai-api'
import { createAiLimit } from '../../server/ai-limit'
import { createApp } from '../../server/app'

const limitConfig = { perHour: 1, perDay: 5, callsPerRun: 2, runMinutes: 30 }

function setup(withKey = true) {
  const seen: string[] = []
  const call: LlmCall = async (system, data, schema) => {
    seen.push(data)
    return { parsed: schema.parse({ pairs: [{ numbers: '영업수익', report: '매출' }] }), input: 10, output: 5 }
  }
  const logs: string[] = []
  const app = createApp({
    llm: withKey ? { provider: 'openai', create: () => llmPlaces(call) } : undefined,
    limit: createAiLimit(limitConfig),
    log: (l) => logs.push(l),
  })
  const post = (path: string, body?: unknown, ticket?: string) =>
    app.request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(ticket ? { [AI_RUN_HEADER]: ticket } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  return { app, post, seen, logs }
}

const pairs = { numberItems: ['영업수익'], reportItems: ['매출'] }

describe('웹 데모 서버', () => {
  it('표를 받아 곳을 부르면 LLM 답을 돌려주고, 로그에는 자료 없이 토큰만 남긴다', async () => {
    const { post, seen, logs } = setup()
    const run = await post('/api/ai/runs')
    expect(run.status).toBe(200)
    const { ticket } = (await run.json()) as { ticket: string }
    const res = await post('/api/ai/pairs', pairs, ticket)
    expect(await res.json()).toEqual({ result: [{ numbers: '영업수익', report: '매출' }] })
    expect(seen[0]).toContain('영업수익')
    expect(logs.join('\n')).not.toContain('영업수익')
    expect(logs.join('\n')).toContain('입력 10 출력 5')
  })

  it('표 없이 부르면 403, 형식이 틀리면 표를 쓰지 않고 400, 호출 상한을 넘으면 429', async () => {
    const { post } = setup()
    expect((await post('/api/ai/pairs', pairs)).status).toBe(403)
    const { ticket } = (await (await post('/api/ai/runs')).json()) as { ticket: string }
    expect((await post('/api/ai/pairs', { numberItems: '영업수익' }, ticket)).status).toBe(400)
    expect((await post('/api/ai/pairs', pairs, ticket)).status).toBe(200)
    expect((await post('/api/ai/pairs', pairs, ticket)).status).toBe(200)
    expect((await post('/api/ai/pairs', pairs, ticket)).status).toBe(429)
  })

  it('시간당 실행 한도를 넘으면 429와 다시 열리는 시각을 주고, 상태에 남은 수가 보인다', async () => {
    const { app, post } = setup()
    expect((await post('/api/ai/runs')).status).toBe(200)
    const limited = await post('/api/ai/runs')
    expect(limited.status).toBe(429)
    expect(await limited.json()).toMatchObject({ error: 'LIMIT' })
    expect(await (await app.request('/api/ai')).json()).toMatchObject({ enabled: true, provider: 'openai', remaining: 0, perHour: 1 })
  })

  it('키가 없으면 AI를 끄고 실행을 주지 않는다', async () => {
    const { app, post } = setup(false)
    expect(await (await app.request('/api/ai')).json()).toMatchObject({ enabled: false, provider: null })
    expect((await post('/api/ai/runs')).status).toBe(503)
  })
})
