// 에이전트 실행기. 단계 순서는 여기 고정되어 있고, LLM이 정하지 않는다 (기획서 v0.2 7절, D18).
// 형식·LLM·kordoc은 deps로 받는다. agent는 adapters를 직접 import하지 않는다 (CONVENTIONS 4절).
import type { AgentEventBody, AgentName, StepName, Where } from '../shared/agent-events'
import type { ChangeLine } from '../shared/changes'
import type {
  Card,
  ChoiceAnswer,
  ChoiceRequest,
  EditPlan,
  Option,
  Picked,
  Question,
  Selection,
} from '../shared/choices'
import { codePlan } from '../core/edit-plan.ts'
import { splitCardId } from '../core/find-patterns.ts'
import { DATE, DATE_BASIS, mergeLines } from '../core/report-lines.ts'
import { parseNumber } from '../core/parse-number.ts'

export interface SourceOptions {
  cause: Option[]
  outlook: Option[]
}

export interface Deps<Loaded extends { rows: string[] }, Matched, Calc> {
  /** 1. 수치 파일과 지난 분기 보고서를 읽는다. rows는 왼쪽 표의 행 ID */
  read(): Promise<Loaded>
  /** 2. 항목 맞추기 */
  match(loaded: Loaded): Promise<Matched>
  /** 3. 계산 */
  calculate(matched: Matched): Calc
  /** 4. 패턴 후보 (코드 규칙) */
  findPatterns(calc: Calc): Card[]
  /** 4. 해석 후보 (코드 계산 + LLM). 카드 ID → 선택지 */
  interpret(cards: Card[], calc: Calc): Promise<Record<string, Option[]>>
  /** 4. 원인·전망 후보 (사용자 자료에서, 출처 검사를 거친 것만). 카드 ID → 선택지 */
  findSources(cards: Card[]): Promise<Record<string, SourceOptions>>
  /** 5. 편집 계획 (편집장). 다룰 이야기의 순서대로 묻고, 다루지 않을 카드는 묻지 않는다. 없으면 카드 순서대로 모두 묻는다 */
  plan?(cards: Card[], calc: Calc): Promise<EditPlan>
  /** 고른 데이터로 그릴 수 있는 그래프·표. 마지막은 문장만(chart·table 없음) */
  views(cards: Card[], calc: Calc): Option[]
  /** 고른 그래프·표를 넣는 줄. at은 같은 이야기의 문장 줄 위치(없으면 그 항목 문단 뒤). 문장만이면 null */
  viewLine(view: Option, card: Card, requestIds: string[], at?: string): ChangeLine | null
  /** 6절 2번의 A·B 표현 */
  wordings(card: Card, calc: Calc): Option[]
  /** 코드가 사용자 선택 없이 넣는 줄: 표·한 줄 수치의 숫자 갱신, 지난 분기 설명 줄(글머리표·각주) 지우기 */
  tableLines(calc: Calc): ChangeLine[]
  /** 표·차트 칸의 이름("영업비용 · 인건비 · 3Q23"). 값이 없어 비울 칸을 물을 때 보인다 */
  cellName?(location: string, table: ChangeLine[]): string
  /** 글 칸이 있는 쪽(절)에서 다루는 수치 파일 항목들. 그 항목 카드의 원인·전망 후보를 칸의 선택지로 준다 */
  slotItems?(location: string): string[]
  /** 사람이 빈 칸에 적은 값을 수치에 넣는다. 다시 계산할 Matched와, 항목·기간을 몰라 넣지 못한 칸 */
  addValues?(matched: Matched, values: { location: string; value: number }[], table: ChangeLine[]): { matched: Matched; left: string[] }
  /** 6. 카드 하나의 선택으로 수정 줄을 만든다. attempt는 1부터, 재시도면 다듬기를 끄는 등에 쓴다 */
  compose(selection: Selection, requestIds: string[], attempt: number): Promise<ChangeLine[]>
  /** 7. 검수. 문제 목록, 없으면 빈 배열 */
  review(lines: ChangeLine[]): string[]
  /** 8. 사본에 반영하고 결과 파일 경로를 돌려준다 */
  patch(lines: ChangeLine[]): Promise<string>
  /** 9. 결과 파일을 다시 읽어 대조한다. 문제 목록 */
  verify(output: string, lines: ChangeLine[]): Promise<string[]>
  /** 사용자에게 묻고 답을 기다린다. 화면 연결은 choice-broker */
  ask(request: ChoiceRequest): Promise<ChoiceAnswer>
}

type NewRequest = ChoiceRequest extends infer R ? (R extends ChoiceRequest ? Omit<R, 'id'> : never) : never

export const MAX_REVIEW = 3
export const MAX_VERIFY = 2

// node 로 바로 돌리는 스크립트(check-pipeline)가 읽을 수 있게 매개변수 속성을 쓰지 않는다
export class AgentStop extends Error {
  readonly code: string
  readonly detail?: string
  constructor(code: string, message: string, detail?: string) {
    super(message)
    this.code = code
    this.detail = detail
  }
}

export async function runReport<L extends { rows: string[] }, M, C>(
  deps: Deps<L, M, C>,
  onEvent: (event: AgentEventBody & { seq: number }) => void,
  signal?: AbortSignal,
): Promise<string | null> {
  let seq = 0
  let step: StepName = 'read'
  const emit = (body: AgentEventBody) => onEvent({ ...body, seq: ++seq })
  const enter = (next: StepName) => {
    if (signal?.aborted) throw new AgentStop('ABORTED', '사용자가 작업을 멈췄습니다')
    step = next
    emit({ type: 'step', step })
  }
  const cursor = (agent: AgentName, where: Where) => emit({ type: 'cursor', step, agent, where })

  let nextId = 0
  const ask = async (request: NewRequest): Promise<{ id: string; answer: ChoiceAnswer }> => {
    const full = { ...request, id: `q${++nextId}` } as ChoiceRequest
    // 유효하지 않은 답(없는 선택지, 빈 글)은 받지 않고 다시 묻는다
    for (;;) {
      emit({ type: 'wait', step, request: full })
      const answer = await untilAborted(deps.ask(full), signal)
      if (answer.requestId === full.id && isValid(full, answer)) return { id: full.id, answer }
    }
  }

  try {
    enter('read')
    const loaded = await deps.read()
    for (const row of loaded.rows) cursor('find', { panel: 'table', target: row })

    enter('match')
    cursor('find', { panel: 'report' })
    const matched = await deps.match(loaded)

    enter('calc')
    let calc = deps.calculate(matched)
    for (const row of loaded.rows) cursor('calc', { panel: 'table', target: row })

    enter('candidates')
    const cards = deps.findPatterns(calc)
    for (const card of cards) emit({ type: 'card', step, agent: 'calc', card })
    // 해석(초록), 원인·전망(파랑), 편집 계획(편집장)은 서로 기다리지 않는다
    cursor('calc', { panel: 'side' })
    cursor('find', { panel: 'report' })
    if (deps.plan) cursor('editor', { panel: 'side' })
    const [interpretations, sources, planned] = await untilAborted(
      Promise.all([deps.interpret(cards, calc), deps.findSources(cards), deps.plan?.(cards, calc)]),
      signal,
    )

    enter('plan')
    const byId = new Map(cards.map((c) => [c.id, c]))
    // 계획이 없으면(키 없음) 같은 항목끼리 카드 순서대로 묶는다. 화면도 이 묶음으로 보여준다
    const plan = planned ?? codePlan(cards)
    emit({ type: 'plan', step, agent: planned ? 'editor' : 'calc', plan })

    enter('choose')
    const approved: ChangeLine[] = []
    // selection이 없으면 문장 없이 그래프·표만 넣은 이야기다
    const chosen: { selection: Selection | null; ids: string[]; card: Card; view: Option }[] = []
    const storyLines = async (c: (typeof chosen)[number], attempt: number) => {
      const lines = c.selection ? await deps.compose(c.selection, c.ids, attempt) : []
      const v = deps.viewLine(c.view, c.card, c.ids, lines[0]?.location)
      return v ? [...lines, v] : lines
    }
    // 이야기마다 쓸 데이터 → 그래프·표 → 문장 → 반영 순서로 묻는다. 계획이 없으면 같은 항목끼리 카드 순서대로
    for (const story of plan.stories) {
      const storyCards = story.cardIds.map((id) => byId.get(id)!)
      const data = await ask({ kind: 'data', story: { title: story.title, reason: story.reason }, cards: storyCards })
      const picks = 'picks' in data.answer ? data.answer.picks : []
      const picked = storyCards.filter((c) => picks.includes(c.id))
      if (!picked.length) continue

      for (;;) {
        const ids = [data.id]
        const views = deps.views(picked, calc)
        // 넣을 수 있는 것이 문장뿐이면(HWPX) 묻지 않는다
        let view = views[0]!
        if (views.length > 1) {
          const shown = await ask({ kind: 'view', cardIds: picked.map((c) => c.id), options: views })
          ids.push(shown.id)
          view = views.find((o) => o.id === pickOf(shown.answer))!
        }
        const question = async (kind: Question, cardId: string, options: Option[]): Promise<Picked | null> => {
          const { id, answer } = await ask({ kind, cardId, options })
          ids.push(id)
          return toPicked(answer, options)
        }
        // 표현은 고른 카드들의 문장을 모두 보여주고, 둘 이상이면 A 문장을 이은 것을 맨 앞에 둔다. 고른 표현의 첫 카드로 해석·원인·전망을 묻는다
        const wordings = picked.map((c) => deps.wordings(c, calc))
        const parts = wordings.filter((w) => w.length).map((w, i, all) => {
          // 뒤 문장이 같은 주어면 숫자 없는 B에서 주어를 빼서 잇는다 ("미디어는 … 55십억원입니다. 4분기 연속 감소했습니다.")
          const subject = all[0]![0]!.label.split(' ')[0]!
          const b = w[1]
          if (i === 0 || !b || w[0]!.label.split(' ')[0] !== subject) return w[0]!
          return { ...b, label: b.label.slice(subject.length).trim() }
        })
        // 개조식 문장("▪ (QoQ) 매출 -4%")이 같은 머리면 머리를 한 번만 쓰고 쉼표로 잇는다 ("▪ (QoQ) 매출 -4%, 플랫폼 부문 -1%")
        const firsts = wordings.filter((w) => w.length).map((w) => w[0]!)
        const head = (o: Option) => /^\S \((?:YoY|QoQ)\) /.exec(o.label)?.[0]
        const tag = firsts[0] && head(firsts[0])
        const noted = tag !== undefined && firsts.every((o) => head(o) === tag)
        const join = noted ? firsts : parts
        const label = noted ? `${tag}${firsts.map((o) => o.label.slice(tag.length)).join(', ')}` : parts.map((o) => o.label).join(' ')
        const joined: Option[] = join.length > 1 ? [{ id: join.map((o) => o.id).join('+'), label, basis: join.flatMap((o) => o.basis ?? []) }] : []
        const wording = await question('wording', picked[0]!.id, [...joined, ...wordings.flat()])
        if (!wording && !view.chart && !view.table) break // 문장도 그래프·표도 없으면 다루지 않는다
        let selection: Selection | null = null
        let card = picked[0]!
        if (wording) {
          card = ('option' in wording && picked.find((c) => wording.option.id.startsWith(`${c.id}/`))) || card
          selection = {
            card,
            view,
            wording,
            interpretation: await question('interpretation', card.id, interpretations[card.id] ?? []),
            cause: await question('cause', card.id, sources[card.id]?.cause ?? []),
            outlook: await question('outlook', card.id, sources[card.id]?.outlook ?? []),
          }
        }
        const story = { selection, ids, card, view }
        const lines = await storyLines(story, 1)
        for (const line of lines) cursor('edit', { panel: 'report', target: line.location })
        // 반영 전에 이 이야기가 고치는 곳만 검수해 보여준다. 직접 쓴 문장의 틀린 숫자는 다시 만들어도 같으므로 사용자가 고쳐야 한다
        for (const line of lines) cursor('review', { panel: 'report', target: line.location })
        const here = new Set(lines.map((l) => l.location))
        const problems = deps.review(mergeLines([...deps.tableLines(calc), ...approved, ...lines])).filter((p) => here.has(p.slice(0, p.indexOf(':'))))
        const apply = await ask({ kind: 'apply', cardId: card.id, lines, problems, view })
        if (pickOf(apply.answer) === 'yes') {
          ids.push(apply.id)
          approved.push(...lines)
          chosen.push(story)
          break
        }
      }
    }

    enter('changes')
    // 글 칸의 후보: 그 쪽 항목 카드의 원인·전망 후보 중 이번 분기 메모에서 나온 것. 지난 보고서 문장은 지난 분기 설명이라 그 칸에 다시 쓰지 않는다
    const slotOptions = (items: string[]): Option[] => {
      const all = cards.filter((c) => items.includes(splitCardId(c.id).item)).flatMap((c) => [...(sources[c.id]?.cause ?? []), ...(sources[c.id]?.outlook ?? [])])
      return all.filter((o, k) => o.sources?.some((s) => s.file !== 'lastReport') && all.findIndex((x) => x.label === o.label) === k)
    }
    let table = deps.tableLines(calc)
    // 수치 파일에 값이 없어 비울 칸은 사람에게 묻는다. 적은 값은 수치에 넣고 다시 계산한다(같은 행의 증감률 칸도 채워진다).
    // 항목·기간을 모르는 칸은 그 칸에만 쓰고, 적은 글이 근거다
    const written: { location: string; value: number; text: string; basis?: string[] }[] = []
    const offered = new Set<string>() // 한 번 쓴 후보는 다음 칸에 다시 주지 않는다
    // 채우지 못한 글 칸(그 칸이 말하던 항목을 못 찾음)과 날짜도 묻는다. 적은 글은 그 칸에 그대로 들어간다
    for (const l of table) {
      const date = l.basis[0] === DATE_BASIS
      if (!date && (l.after !== '' || l.before === '' || l.location.includes('+'))) continue
      const label = date ? '발표일 (이번 보고서 날짜)' : (deps.cellName?.(l.location, table) ?? l.location)
      const options = isCell(l.location) || date ? [] : slotOptions(deps.slotItems?.(l.location) ?? []).filter((o) => !offered.has(o.label))
      const { answer } = await ask({ kind: 'fill', location: l.location, label, before: l.before, ...(options.length ? { options } : {}) })
      const o = options.find((x) => x.id === pickOf(answer))
      if (o) {
        offered.add(o.label)
        written.push({ location: l.location, value: NaN, text: o.label, basis: (o.sources ?? []).map((s) => s.text) })
      }
      if ('write' in answer) written.push({ location: l.location, value: parseNumber(answer.write) ?? NaN, text: answer.write.trim() })
    }
    if (written.length) {
      const added = deps.addValues?.(matched, written.filter((w) => isCell(w.location)), table)
      if (added && added.left.length < written.length) {
        calc = deps.calculate(added.matched)
        table = deps.tableLines(calc)
      }
      const left = new Set([...(added?.left ?? written.map((w) => w.location)), ...written.filter((w) => !isCell(w.location)).map((w) => w.location)])
      for (const w of written.filter((x) => left.has(x.location))) {
        const k = table.findIndex((l) => l.location === w.location)
        const date = table[k]?.basis[0] === DATE_BASIS
        // 글 칸의 글머리표는 지킨다 ("▪ (YoY) …" 칸에 고른 후보는 "▪ …")
        const mark = isCell(w.location) || date ? undefined : /^\s*[-*▪•·]\s+/.exec(table[k]?.before ?? '')?.[0]
        const text = mark && !/^\s*[-*▪•·]/.test(w.text) ? mark + w.text : w.text
        if (k >= 0) table[k] = { ...table[k]!, after: date ? table[k]!.before.replace(DATE, text) : text, basis: w.basis ?? [`사람이 적은 값 ${w.text}`] }
      }
    }
    // 같은 문단을 고치는 카드(급변, 이익률)의 줄은 하나로 합친다
    let lines = mergeLines([...table, ...approved])
    const allowed = new Set(chosen.flatMap((c) => c.ids))

    enter('review')
    for (let attempt = 1; ; attempt++) {
      // 줄마다 보내지 않는다. 보고서 패널에는 줄 단위 커서 자리가 없어 화면만 줄 수(수백)만큼 다시 그린다
      cursor('review', { panel: 'report' })
      const problems = [...unchosen(lines, table, allowed), ...deps.review(lines)]
      if (problems.length === 0) break
      emit({ type: 'review-failed', step, attempt, problems })
      if (attempt >= MAX_REVIEW) throw new AgentStop('REVIEW_FAILED', '검수를 통과하지 못했습니다', problems.join('\n'))
      const recomposed = await Promise.all(chosen.map((c) => storyLines(c, attempt + 1)))
      lines = mergeLines([...table, ...recomposed.flat()])
    }

    for (let attempt = 1; ; attempt++) {
      enter('patch')
      cursor('edit', { panel: 'report' })
      const output = await deps.patch(lines)
      enter('verify')
      cursor('review', { panel: 'report' })
      const problems = await deps.verify(output, lines)
      if (problems.length === 0) {
        emit({ type: 'done', step, output })
        return output
      }
      if (attempt >= MAX_VERIFY) throw new AgentStop('VERIFY_FAILED', '저장한 파일의 숫자가 맞지 않습니다', problems.join('\n'))
    }
  } catch (e) {
    const error =
      e instanceof AgentStop
        ? { code: e.code, message: e.message, ...(e.detail ? { detail: e.detail } : {}) }
        : { code: 'UNEXPECTED', message: '처리 중 오류가 났습니다', detail: String(e) }
    emit({ type: 'error', step, error })
    return null
  }
}

function pickOf(answer: ChoiceAnswer): string | undefined {
  return 'pick' in answer ? answer.pick : undefined
}

function isValid(request: ChoiceRequest, answer: ChoiceAnswer): boolean {
  if (request.kind === 'fill' && request.options?.some((o) => o.id === pickOf(answer))) return true
  if (request.kind === 'fill') return 'skip' in answer || ('write' in answer && (isCell(request.location) ? parseNumber(answer.write) !== null : answer.write.trim() !== ''))
  if (request.kind === 'apply') {
    const pick = pickOf(answer)
    if (request.problems.length) return pick === 'no' // 검수에 걸린 줄은 반영할 수 없다
    return pick === 'yes' || pick === 'no'
  }
  if (request.kind === 'data') return 'picks' in answer && answer.picks.every((id) => request.cards.some((c) => c.id === id))
  if ('pick' in answer) return request.options.some((o) => o.id === answer.pick)
  if (request.kind === 'view') return false // 그래프·표·문장만 중 하나는 골라야 한다
  if ('write' in answer) return answer.write.trim().length > 0
  return 'skip' in answer
}

function toPicked(answer: ChoiceAnswer, options: Option[]): Picked | null {
  if ('pick' in answer) return { option: options.find((o) => o.id === answer.pick)! }
  if ('write' in answer) return { written: answer.write.trim() }
  return null
}

/** 사용자 선택 없이 문장 줄이 들어가는 것을 막는다. tableLines가 만든 표 숫자 줄만 예외 */
function unchosen(lines: ChangeLine[], table: ChangeLine[], allowed: Set<string>): string[] {
  return lines
    .filter((l) => !table.includes(l))
    .filter((l) => l.choiceIds.length === 0 || !l.choiceIds.every((id) => allowed.has(id)))
    .map((l) => `UNCHOSEN: ${l.location} 줄은 사용자가 고른 것이 아니다`)
}

function untilAborted<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(new AgentStop('ABORTED', '사용자가 작업을 멈췄습니다'))
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new AgentStop('ABORTED', '사용자가 작업을 멈췄습니다'))
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (v) => (signal.removeEventListener('abort', onAbort), resolve(v)),
      (e) => (signal.removeEventListener('abort', onAbort), reject(e)),
    )
  })
}

const isCell = (location: string) => /:r\d+:c\d+$/.test(location)
