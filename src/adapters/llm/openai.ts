// LLM 네 곳을 OpenAI Responses API로 부른다. 키는 OPENAI_API_KEY
import OpenAI from 'openai'
import { zodTextFormat } from 'openai/helpers/zod'
import llm from '../../../config/llm.json' with { type: 'json' }
import { llmPlaces } from './places.ts'

export function openaiLlm(client = new OpenAI()) {
  return llmPlaces(async (system, data, schema) => {
    const res = await client.responses.parse({
      model: llm.openai.model,
      reasoning: { effort: llm.openai.effort as 'low' },
      instructions: system,
      input: data,
      text: { format: zodTextFormat(schema, 'answer') },
    })
    if (!res.output_parsed) throw new Error(`답을 받지 못함 (${res.status})`)
    return { parsed: schema.parse(res.output_parsed), input: res.usage?.input_tokens ?? 0, output: res.usage?.output_tokens ?? 0 }
  })
}
