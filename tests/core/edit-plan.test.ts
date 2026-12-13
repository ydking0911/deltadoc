import { describe, expect, it } from 'vitest'
import { checkPlan, codePlan } from '../../src/core/edit-plan'
import type { Card } from '../../src/shared/choices'

const card = (id: string): Card => ({ id, agent: 'calc', title: id, evidence: [], chart: { kind: 'bar-compare', title: '', series: [] } })
const cards = ['qoq:매출', 'yoy:매출', 'qoq:법인세비용', 'streak:구독', 'yoy:기타비용'].map(card)

describe('codePlan', () => {
  it('카드 순서 그대로 같은 항목끼리 묶고 모두 다룬다', () => {
    expect(codePlan(cards)).toEqual({
      stories: [
        { title: '매출', cardIds: ['qoq:매출', 'yoy:매출'], reason: '코드 규칙 순서' },
        { title: '법인세비용', cardIds: ['qoq:법인세비용'], reason: '코드 규칙 순서' },
        { title: '구독', cardIds: ['streak:구독'], reason: '코드 규칙 순서' },
        { title: '기타비용', cardIds: ['yoy:기타비용'], reason: '코드 규칙 순서' },
      ],
      skipped: [],
      requests: [],
    })
  })
})

describe('checkPlan', () => {
  it('없는 카드와 겹친 카드는 버리고, 계획에 없는 카드는 다루지 않음으로 남긴다', () => {
    const { plan, dropped } = checkPlan(
      {
        stories: [
          { title: '매출 성장', cardIds: ['yoy:매출', 'qoq:매출', 'qoq:없는항목'], reason: '가장 큰 항목' },
          { title: '중복', cardIds: ['yoy:매출'], reason: '' },
        ],
        skipped: [{ cardId: 'qoq:법인세비용', reason: '기준값이 작다' }],
        requests: ['기타비용이 준 이유를 메모에 적어 주세요', ' '],
      },
      cards,
      [],
    )
    expect(plan.stories).toEqual([{ title: '매출 성장', cardIds: ['yoy:매출', 'qoq:매출'], reason: '가장 큰 항목' }])
    expect(plan.skipped.map((s) => s.cardId)).toEqual(['qoq:법인세비용', 'streak:구독', 'yoy:기타비용'])
    expect(plan.requests).toEqual(['기타비용이 준 이유를 메모에 적어 주세요'])
    expect(dropped.map((d) => d.reason)).toEqual(['매출 성장: 없는 카드', '중복: 이미 다른 곳에 있는 카드'])
  })

  it('지난 보고서에 문장이 있는 항목은 빼지 못하고 다시 넣는다', () => {
    const { plan, dropped } = checkPlan(
      { stories: [{ title: '매출', cardIds: ['qoq:매출'], reason: '' }], skipped: [{ cardId: 'yoy:기타비용', reason: '작다' }], requests: [] },
      cards,
      ['매출', '기타비용'],
    )
    expect(plan.stories.at(-1)).toMatchObject({ title: '기타비용', cardIds: ['yoy:기타비용'] })
    expect(plan.skipped.map((s) => s.cardId)).toEqual(['yoy:매출', 'qoq:법인세비용', 'streak:구독'])
    expect(dropped).toEqual([{ label: '기타비용', reason: '편집장이 뺐지만 지난 보고서에 문장이 있어 다시 넣음' }])
  })

  it('지난 보고서에 없는 항목도 다시 넣어 다룰지 묻는다', () => {
    const { plan, dropped } = checkPlan({ stories: [{ title: '매출', cardIds: ['qoq:매출'], reason: '' }], skipped: [], requests: [] }, cards, ['매출'], ['법인세비용'])
    expect(plan.stories.at(-1)).toEqual({ title: '법인세비용', cardIds: ['qoq:법인세비용'], reason: '지난 보고서에 없는 항목이라 다룰지 묻는다 (코드 규칙)' })
    expect(dropped).toEqual([{ label: '법인세비용', reason: '편집장이 뺐지만 지난 보고서에 없는 항목이라 다시 넣음' }])
  })
})
