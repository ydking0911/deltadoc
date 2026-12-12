// LLM 네 곳을 Claude API로 부른다. 키는 ANTHROPIC_API_KEY
import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import llm from '../../../config/llm.json' with { type: 'json' }
import { llmPlaces } from './places.ts'

export function claudeLlm(client = new Anthropic()) {
  return llmPlaces(async (system, data, schema) => {
    const res = await client.beta.messages.parse({
      model: llm.claude.model,
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: llm.claude.effort as 'low', format: betaZodOutputFormat(schema) },
      system,
      messages: [{ role: 'user', content: data }],
    })
    if (res.stop_reason === 'refusal' || !res.parsed_output) throw new Error(`답을 받지 못함 (${res.stop_reason})`)
    return { parsed: res.parsed_output, input: res.usage.input_tokens, output: res.usage.output_tokens }
  })
}
