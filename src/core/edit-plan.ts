// 편집장 계획의 코드 쪽 (기획서 v0.2 7절 5단계, D13). 무엇을 다룰지·묶음·순서는 편집장(LLM)이 정하고, 여기서는 그 계획이 카드와 맞는지 검사한다.
import type { Card, EditPlan } from '../shared/choices'
import { splitCardId } from './find-patterns.ts'

/** 편집장에게 주는 자료: 항목의 이번 값(크기), 합계 구조, 지난 보고서가 다루는 항목과 제목, 메모 */
export interface PlanContext {
  items: { item: string; value: number; unit: string }[]
  breakdowns: string[]
  mentioned: string[]
  headings: string[]
  memo: string
}

/** LLM 없이 쓰는 계획: 카드 순서 그대로, 같은 항목끼리 한 이야기. 모든 카드를 다룬다 */
export function codePlan(cards: Card[]): EditPlan {
  const stories: EditPlan['stories'] = []
  for (const card of cards) {
    const item = splitCardId(card.id).item
    const story = stories.find((s) => s.title === item)
    if (story) story.cardIds.push(card.id)
    else stories.push({ title: item, cardIds: [card.id], reason: '코드 규칙 순서' })
  }
  return { stories, skipped: [], requests: [] }
}

/**
 * 편집장이 낸 계획을 카드에 맞춘다.
 * - 없는 카드 ID는 버리고, 두 번 나온 카드는 처음 자리만 둔다. 카드가 없는 이야기는 버린다.
 * - 계획에 없는 카드는 "다루지 않음"으로 둔다 (사용자가 되살릴 수 있게 남긴다).
 * - 지난 보고서가 문장으로 다루는 항목(mentioned)은 뺄 수 없다. 그 문단에 지난 값이 남기 때문이다. 다 빠졌으면 다시 넣는다.
 * - 지난 보고서에 없는 항목(fresh)도 다시 넣는다. 넣을지는 사람이 데이터 질문에서 정한다(아무것도 고르지 않으면 뺀다).
 */
export function checkPlan(raw: EditPlan, cards: Card[], mentioned: string[], fresh: string[] = []): { plan: EditPlan; dropped: { label: string; reason: string }[] } {
  const known = new Set(cards.map((c) => c.id))
  const used = new Set<string>()
  const dropped: { label: string; reason: string }[] = []
  const take = (id: string, where: string) => {
    if (!known.has(id)) dropped.push({ label: id, reason: `${where}: 없는 카드` })
    else if (used.has(id)) dropped.push({ label: id, reason: `${where}: 이미 다른 곳에 있는 카드` })
    else return used.add(id), true
    return false
  }
  const stories = raw.stories.map((s) => ({ ...s, cardIds: s.cardIds.filter((id) => take(id, s.title)) })).filter((s) => s.cardIds.length > 0)
  const skipped = raw.skipped.filter((s) => take(s.cardId, '다루지 않음'))
  for (const c of cards) if (!used.has(c.id)) skipped.push({ cardId: c.id, reason: '편집장이 계획에 넣지 않음' })

  const itemOf = (id: string) => splitCardId(id).item
  for (const item of [...mentioned, ...fresh]) {
    const isNew = !mentioned.includes(item)
    if (stories.some((s) => s.cardIds.some((id) => itemOf(id) === item))) continue
    const back = skipped.filter((s) => itemOf(s.cardId) === item)
    if (!back.length) continue
    for (const b of back) skipped.splice(skipped.indexOf(b), 1)
    stories.push({ title: item, cardIds: back.map((b) => b.cardId), reason: isNew ? '지난 보고서에 없는 항목이라 다룰지 묻는다 (코드 규칙)' : '지난 보고서에 이 항목 문장이 있어 다룬다 (코드 규칙)' })
    dropped.push({ label: item, reason: isNew ? '편집장이 뺐지만 지난 보고서에 없는 항목이라 다시 넣음' : '편집장이 뺐지만 지난 보고서에 문장이 있어 다시 넣음' })
  }
  return { plan: { stories, skipped, requests: raw.requests.filter((r) => r.trim()) }, dropped }
}
