// 웹 데모 서버의 길. 정적 파일(웹 데모 빌드)과 LLM 네 곳(/api/ai)을 낸다.
// 키와 지시문(places.ts)은 이 프로세스에만 있다. 브라우저가 보낸 자료는 형식(Zod)과 크기를 검사하고, 로그에는 곳·토큰·시간만 남긴다.
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { compress } from 'hono/compress'
import { secureHeaders } from 'hono/secure-headers'
import type { LlmUse, llmPlaces } from '../src/adapters/llm/places.ts'
import { AI_API, AI_RUN_HEADER, aiPlaces, aiRequests, type AiPlace, type AiStatus } from '../src/shared/ai-api.ts'
import type { AiLimit } from './ai-limit.ts'

type Places = Omit<ReturnType<typeof llmPlaces>, 'uses'>

export interface AppOptions {
  /** 호출 하나마다 새 네 곳을 만든다(uses가 쌓이지 않게). 키가 없으면 undefined */
  llm?: { provider: 'openai' | 'claude'; create(): Places & { uses: LlmUse[] } }
  limit: AiLimit
  /** 웹 데모 빌드 폴더. 없으면 정적 파일을 내지 않는다 (테스트) */
  publicDir?: string
  log?: (line: string) => void
}

/** 받은 자료를 곳마다 형식으로 검사하고, 맞으면 그 곳을 부를 함수를 돌려준다 */
function prepare(place: AiPlace, raw: unknown): ((p: Places) => Promise<unknown>) | null {
  switch (place) {
    case 'pairs': {
      const r = aiRequests.pairs.safeParse(raw)
      return r.success ? (p) => p.proposePairs(r.data.numberItems, r.data.reportItems) : null
    }
    case 'interpretations': {
      const r = aiRequests.interpretations.safeParse(raw)
      return r.success ? (p) => p.proposeInterpretations(r.data.cards, r.data.calc) : null
    }
    case 'sources': {
      const r = aiRequests.sources.safeParse(raw)
      return r.success ? (p) => p.proposeSources(r.data.cards, r.data.paragraphs) : null
    }
    case 'polish': {
      const r = aiRequests.polish.safeParse(raw)
      return r.success ? (p) => p.polish(r.data.chosen, r.data.lastParagraph) : null
    }
  }
}

export function createApp({ llm, limit, publicDir, log = console.log }: AppOptions) {
  const app = new Hono()
  app.use(secureHeaders())
  app.use(compress())

  const status = (): AiStatus => ({ enabled: !!llm, provider: llm?.provider ?? null, ...limit.status() })

  app.get('/api/health', (c) => c.json({ ok: true }))
  app.get(AI_API, (c) => c.json(status()))

  app.use(`${AI_API}/*`, bodyLimit({ maxSize: 512 * 1024, onError: (c) => c.json({ error: 'TOO_LARGE' }, 413) }))

  app.post(`${AI_API}/runs`, (c) => {
    if (!llm) return c.json({ error: 'OFF' }, 503)
    const r = limit.start()
    if ('limited' in r) return c.json({ error: 'LIMIT', resetsAt: r.resetsAt }, 429)
    log(`[demo] AI 실행 시작 (남은 ${r.remaining})`)
    return c.json(r)
  })

  app.post(`${AI_API}/:place`, async (c) => {
    const place = c.req.param('place') as AiPlace
    if (!aiPlaces.includes(place)) return c.json({ error: 'NOT_FOUND' }, 404)
    if (!llm) return c.json({ error: 'OFF' }, 503)
    const run = prepare(place, await c.req.json().catch(() => undefined))
    if (!run) return c.json({ error: 'BAD_REQUEST' }, 400)
    const used = limit.use(c.req.header(AI_RUN_HEADER) ?? '')
    if (used === 'unknown') return c.json({ error: 'NO_RUN' }, 403)
    if (used === 'spent') return c.json({ error: 'LIMIT' }, 429)
    const places = llm.create()
    const result = await run(places)
    for (const u of places.uses) log(`[demo] ${u.place} 입력 ${u.input} 출력 ${u.output} 토큰 ${u.ms}ms${u.error ? ` 실패: ${u.error.slice(0, 200)}` : ''}`)
    return c.json({ result })
  })

  if (publicDir) {
    app.use(
      '/*',
      serveStatic({
        root: publicDir,
        // 해시가 붙은 묶음과 폰트는 오래 두고, index.html 은 매번 확인해서 배포하면 바로 새 버전이 보이게 한다
        onFound: (path, c) => c.header('Cache-Control', path.includes('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'),
      }),
    )
  }
  return app
}
