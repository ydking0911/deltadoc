import { describe, expect, it } from 'vitest'
import { llmPlaces, type LlmCall } from '../../src/adapters/llm/places'

describe('llmPlaces', () => {
  it('받은 답을 돌려주고, 부르다 실패하면 빈 답으로 이어 간다', async () => {
    let fail = false
    const call: LlmCall = async (_s, _d, schema) => {
      if (fail) throw new Error('429')
      return { parsed: schema.parse({ pairs: [{ numbers: '영업수익', report: '매출' }] }), input: 10, output: 5 }
    }
    const llm = llmPlaces(call)
    expect(await llm.proposePairs(['영업수익'], ['매출'])).toEqual([{ numbers: '영업수익', report: '매출' }])
    fail = true
    expect(await llm.proposePairs(['영업수익'], ['매출'])).toEqual([])
    expect(llm.uses.map((u) => [u.place, u.input, u.error])).toEqual([
      ['항목 짝', 10, undefined],
      ['항목 짝', 0, '429'],
    ])
  })
})
