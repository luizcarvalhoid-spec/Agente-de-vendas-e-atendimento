import { chatPreferencesSchema } from '../contracts/chat.js'
import {
  hasFaqTopic,
  planChatGrounding,
  hasFaqIntent,
  isCommercialUpdate,
  isNonCommercialClause,
  bindClaimVerification,
  omitUnsupportedClaimDirectives,
  shortProductFact,
  type ChatGroundingPlan,
  type ProductIntentVocabulary,
} from './chat-grounding-planner.js'
import {
  asksForAlternative, asksForCheaper, asksForDiscount, decideObjection, isObjectionClause, readObjections, resumesSearch,
  type Objections,
} from './objection-strategy.js'
import { matchesClarificationQuestion } from './conversation-language.js'

export { matchesClarificationQuestion } from './conversation-language.js'

export type Need<T> =
  | { readonly origin: 'declared' | 'inferred'; readonly value: T }
  | { readonly origin: 'absent' }
  | { readonly origin: 'ambiguous'; readonly conservativeValue?: T }

export function needFrom<T>(current: T | undefined, historical?: T): Need<T> {
  if (current !== undefined) return { origin: 'declared', value: current }
  if (historical !== undefined) return { origin: 'inferred', value: historical }
  return { origin: 'absent' }
}

export function needValue<T>(need: Need<T>): T | undefined {
  return 'value' in need ? need.value : undefined
}

export function resolveContextNeed<T>(previous: Need<T> | undefined, current: Need<T> | undefined): Need<T> {
  return current && current.origin !== 'absent' ? current : previous ?? { origin: 'absent' }
}

export function historicalNeed<T>(need: Need<T>): Need<T> {
  return 'value' in need ? { origin: 'inferred', value: need.value } : need
}

interface BudgetPreference {
  readonly maxPrice?: number
}

export interface CustomerNeedsRequest<Preferences extends BudgetPreference = BudgetPreference> {
  readonly message: string
  readonly history: readonly { role: 'user' | 'assistant'; content: string }[]
  readonly preferences?: Preferences
  readonly cart: readonly unknown[]
  readonly recommendationContext?: { readonly productIds: readonly number[] }
}

export interface DomainNeeds {
  readonly category: Need<string>
  readonly objective: Need<string>
  readonly preferences: object
  readonly restrictions: object
}

export interface CustomerNeedsDomain<Preferences extends BudgetPreference, Needs extends DomainNeeds> {
  readonly vocabulary: ProductIntentVocabulary
  interpret(request: CustomerNeedsRequest<Preferences>, comparisonText?: string): Needs
  isPreferenceFollowUp(message: string): boolean
  goal?(message: string, preferences?: Preferences, reply?: string): CommercialGoal
}

interface CommercialGoal {
  readonly category?: Need<string>
  readonly objective?: Need<string>
  readonly explicitChange?: boolean
}

export interface ContextListUpdate<T> {
  readonly add?: readonly T[]
  readonly replace?: readonly T[]
  readonly revoke?: readonly T[]
}

export interface ContextValueEntry<T> {
  readonly value: T
  readonly origin: 'declared' | 'inferred'
  readonly turn: number
}

export function resolveContextValueEntries<T>(
  history: readonly ContextListUpdate<T>[],
  current: ContextListUpdate<T>,
  key: (value: T) => string = String,
  conflicts?: (previous: T, next: T) => boolean,
) {
  const values = new Map<string, ContextValueEntry<T>>()
  const apply = (update: ContextListUpdate<T>, origin: 'declared' | 'inferred', turn: number) => {
    if (update.replace !== undefined) values.clear()
    for (const value of update.revoke ?? []) values.delete(key(value))
    const additions = [...(update.replace ?? []), ...(update.add ?? [])]
    const conflictsWithTurn = (value: T) => conflicts !== undefined && additions.some((next) => conflicts(value, next))
    for (const [previousKey, previous] of values) {
      if (conflictsWithTurn(previous.value)) values.delete(previousKey)
    }
    // Conflicting additions with the same provenance cannot choose a winner by order.
    for (const value of additions) {
      if (conflictsWithTurn(value)) continue
      values.set(key(value), { value, origin, turn })
    }
  }
  history.forEach((update, turn) => apply(update, 'inferred', turn))
  apply(current, 'declared', history.length)
  return [...values.values()]
}

/** An omitted field preserves the active value. Revocation removes only named values. */
export function resolveContextValues<T>(
  history: readonly ContextListUpdate<T>[],
  current: ContextListUpdate<T>,
  key: (value: T) => string = String,
): Need<readonly T[]> {
  const entries = resolveContextValueEntries(history, current, key)
  if (entries.length === 0) return { origin: 'absent' }
  return {
    origin: entries.some(({ origin }) => origin === 'declared') ? 'declared' : 'inferred',
    value: entries.map(({ value }) => value),
  }
}

export interface CustomerNeeds<Needs extends DomainNeeds> {
  readonly explainRecommendation: boolean
  readonly intent: Need<'recommendation' | 'comparison' | 'informational' | 'conversation'>
  readonly plan: ChatGroundingPlan
  readonly budget: Need<number>
  readonly objection: {
    readonly interpretation: Objections
    readonly action: ReturnType<typeof decideObjection>
    readonly information: readonly string[]
  }
  readonly exclusions: {
    readonly declared: readonly number[]
    readonly inferred: readonly number[]
    readonly reconsideration?: ReconsiderationReply
    readonly reconsiderationCandidate?: number
  }
  readonly context: {
    readonly interrupted: boolean
    readonly paused: boolean
    readonly rejectionHeld: boolean
    readonly changedGoal: boolean
    readonly unresolvedRejection: boolean
    readonly recommendationIds: readonly number[]
    readonly history: CustomerNeedsRequest['history']
    readonly budgetAnswerConfirmed: boolean
    readonly budgetEvidenceMissing: boolean
    readonly budgetApproximate: boolean
  }
  readonly domain: Needs
}

export function normalize(value: string) {
  return value
    .normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '')
    .toLocaleLowerCase('pt-BR')
    .replace(/\s+/g, ' ')
    .trim()
}

const budgetRevocation = /^(?:agora )?(?:sem limite de orcamento|nao tenho mais limite de orcamento|nao precisa mais respeitar (?:o )?limite de orcamento)[.!]?$/
const budgetLabel = /(?:(?:meu )?(?:limite|orcamento|teto)(?: do carrinho| para (?:o carrinho|a compra toda))?(?: agora)?(?: e(?: de)?| fica(?: em)?| baixou para| subiu para| de)?|(?:aumentei|reduzi|baixei) (?:meu|o) (?:limite|orcamento|teto) para|(?:so )?(?:posso|consigo) (?:gastar|pagar)(?: (?:ate|no maximo))?|so tenho|(?:nao posso|sem) passar de|preco maximo(?: de)?|ate|no maximo)/
const budgetNumber = /[-+−]?\s*\d+(?:[.,]\d+)*(?: \d{3}(?!\d))*/
const budgetDeclaration = new RegExp(
  `\\b(?:(?<correction>na verdade)[, ]+(?:(?<correctedLabel>${budgetLabel.source}) +)?|(?<label>${budgetLabel.source}) +)` +
    `(?:(?<approximation>uns|umas|cerca de|por volta de) +)?(?<currency>r\\$ *)?(?<amount>${budgetNumber.source})?`,
  'g',
)
const budgetStatementStart = new RegExp(`^(?:(?:agora|na verdade),? +)*(?:${budgetLabel.source})\\b`)
const alternativeBudget = new RegExp(`^ +(?:ou|e) +(?:(?:ate|no maximo) +)?(?:r\\$ *)?(${budgetNumber.source})`)
const nonBudgetAmount = /^ *(?:reais +)?(?:(?:de|no|em) (?:frete|envio|desconto|cupom|reembolso|parcelas?)\b|(?:x|vezes|dias|unidades?|frascos?|por cento)\b|%)/
const purchaseScope = /^ *(?:(?:para|no|pelo|do) (?:o |meu )?carrinho|(?:na|pela|para a) compra (?:toda|inteira|total)|no total|(?:com|incluindo) (?:o )?frete)\b/
const quotedBudget = /"[^"\n]+"|“[^”\n]+”|«[^»\n]+»|(?<!\p{L})'[^'\n]+'(?!\p{L})/gu

function budgetAmount(value?: string) {
  const text = value?.trim()
  if (!text || !/^\d{1,6}(?:[.,]\d{1,2})?$/.test(text)) return undefined
  return chatPreferencesSchema.shape.maxPrice.safeParse(Number(text.replace(',', '.'))).data
}

const hypotheticalBudget = new RegExp(
  '^(?:e )?se eu (?:tivesse|pudesse (?:gastar|pagar))(?: ate| no maximo)? ' +
  '(?<currency>r\\$ *)?(?<amount>' + budgetNumber.source + ')(?<reais> reais)?[.!?]?$',
)

export function hypotheticalBudgetAmount(information: string) {
  const value = normalize(information).match(hypotheticalBudget)?.groups
  return value?.currency || value?.reais ? budgetAmount(value.amount) : undefined
}

function lowestBudget(...ceilings: (number | undefined)[]) {
  const defined = ceilings.filter((value): value is number => value !== undefined)
  return defined.length ? Math.min(...defined) : undefined
}

function extractBudget(value: string) {
  const normalized = normalize(value.replace(quotedBudget, ' '))
  const revoked = budgetRevocation.test(normalized)
  const values = new Set<number>()
  let invalid = false
  let approximate = false
  for (const match of normalized.matchAll(budgetDeclaration)) {
    const { label, correctedLabel, correction, currency, amount, approximation } = match.groups!
    if ((!currency && !amount) || (!label && !correctedLabel && values.size === 0 && !invalid)) continue
    const before = normalized.slice(0, match.index).split(/(?<=[.!?;]) +|, *| +(?:mas|porem) +/).at(-1) ?? ''
    const after = normalized.slice(match.index + match[0].length)
    if (/\b(?:se eu|e se|caso|suponha|supondo|hipoteticamente|orcamento hipotetico)\b/.test(before) ||
      nonBudgetAmount.test(after) ||
      (/^(?:ate|no maximo)$/.test(label ?? '') && /\b(?:custa(?:ria)?|frete|subtotal|desconto|parcelamento)\b/.test(before))) continue
    if (correction || /^(?:aumentei|reduzi|baixei)\b|\b(?:baixou|subiu) para$/.test(label ?? '')) {
      values.clear()
      invalid = false
      approximate = false
    }
    if (purchaseScope.test(after) || /\b(?:carrinho|compra toda)\b/.test(label ?? correctedLabel ?? '') ||
      /\b(?:carrinho|total da compra)\s*$/.test(before) || /^(?:[.,][.,]|\s*\/\s*\d)/.test(after)) {
      invalid = true
      continue
    }
    approximate ||= approximation !== undefined
    const alternatives = [amount]
    let remainder = after
    for (let other = alternativeBudget.exec(remainder); other; other = alternativeBudget.exec(remainder)) {
      const suffix = remainder.slice(other[0].length)
      if (nonBudgetAmount.test(suffix) || purchaseScope.test(suffix)) break
      alternatives.push(other[1])
      remainder = suffix
    }
    for (const token of alternatives) {
      const ceiling = budgetAmount(token)
      if (ceiling === undefined) invalid = true
      else values.add(ceiling)
    }
  }
  const [amount] = values
  const ambiguous = invalid || values.size > 1
  return {
    value: ambiguous ? undefined : amount,
    ambiguous,
    conservativeValue: ambiguous ? lowestBudget(...values) : undefined,
    revoked,
    approximate,
  }
}

function hasBudgetUpdate(reading: ReturnType<typeof extractBudget>) {
  return reading.revoked || reading.ambiguous || reading.value !== undefined
}

function budgetCeiling(budget: Need<number>) {
  return budget.origin === 'ambiguous' ? budget.conservativeValue : needValue(budget)
}

function updateHistoricalBudget(budget: Need<number>, next: ReturnType<typeof extractBudget>): Need<number> {
  if (next.revoked) return { origin: 'absent' }
  if (next.approximate && next.value !== undefined) {
    const limit = Math.min(next.value, budgetCeiling(budget) ?? Infinity)
    return budget.origin === 'ambiguous' ? { origin: 'ambiguous', conservativeValue: limit } : { origin: 'inferred', value: limit }
  }
  if (next.value !== undefined) return { origin: 'inferred', value: next.value }
  if (next.ambiguous) return {
    origin: 'ambiguous',
    conservativeValue: lowestBudget(budgetCeiling(budget), next.conservativeValue),
  }
  return budget
}

export const budgetQuestion = [
  'Qual é o valor máximo que você quer gastar no produto?',
  'Qual valor máximo devo considerar para o produto?',
] as const

export function shortBudgetAnswer(message: string) {
  const amount = normalize(message).match(/^(?:r\$\s*)?(\d{1,6}(?:[.,]\d{1,2})?)(?:\s+reais)?[.!]?$/)?.[1]
  return budgetAmount(amount)
}

function hasBudgetQuestion(
  budget: Need<number>,
  reply: CustomerNeedsRequest['history'][number] | undefined,
  structured?: number,
) {
  const previous = needValue(budget)
  const conflict = budget.origin === 'ambiguous' ||
    (structured !== undefined && previous !== undefined && previous !== structured)
  return conflict && reply?.role === 'assistant' &&
    matchesClarificationQuestion(reply.content, budgetQuestion)
}

function budgetAnswerStatement(message: string, matchesPendingBudget: boolean) {
  const amount = matchesPendingBudget ? shortBudgetAnswer(message) : undefined
  return amount === undefined ? message : `Até R$ ${amount}.`
}

function isBudgetAnswerAttempt(message: string) {
  return /^(?:r\$\s*)?\d+(?:[.,]\d+)?(?:\s+reais)?(?:\s+(?:ou|e)\s+(?:r\$\s*)?\d+(?:[.,]\d+)?(?:\s+reais)?)?[.!]?$/.test(normalize(message))
}

export function historicalUserMessages(request: CustomerNeedsRequest) {
  return request.history
    .filter((message) => message.role === 'user')
    .map((message) => message.content)
}

function endsSearch(message: string) {
  return readObjections(messageParts(message).map(normalize)).primary === 'stop'
}

export function clarificationReply(message: string) {
  const text = normalize(message)
  if (endsSearch(text)) return 'ended'
  if (/^(?:nao quero|prefiro nao) responder[.!]?$/.test(text)) return 'refused'
  if (/^nao sei(?: dizer| responder)?[.!]?$/.test(text)) return 'unknown'
  if (/^(?:tanto faz(?: (?:mesmo|msm))?|nao tenho (?:uma )?preferencia)[.!]?$/.test(text)) return 'indifferent'
  if (/^(?:(?:voce )?pode escolher(?: (?:para|pra|por) mim)?|voce decide|fica a seu criterio|nao faca mais perguntas,? so escolha)[.!]?$/.test(text)) return 'delegated'
  return undefined
}

export const rejectedProductQuestion = [
  'Qual produto você quer deixar de fora? Informe o ID do produto.',
  'Qual é o ID do produto que devo deixar de fora?',
] as const

function changesTopic(message: string) {
  return /^(?:mudando de assunto|outro assunto|vamos falar de|agora sobre)\b/.test(normalize(message))
}

export function asksForProductSelection(normalized: string) {
  return /\b(?:(?:me|voce|pode|poderia) (?:indic[ae][rs]?|recomend[ae][rs]?)|(?:pode|poderia) me ajudar a escolher)\b/.test(normalized)
}

function isInformational(message: string, plan: ChatGroundingPlan) {
  const normalized = normalize(message)
  if (shortProductFact(message)) return true
  if (/^(?:sera que|e se|se eu|suponha|tenho duvida se|gostaria de saber|(?:(?:so|apenas) )?(?:quero|queria) (?:saber|entender|confirmar))\b/.test(normalized)) {
    return true
  }
  const requestsAlternative = /^(?:me mostre|mostre|quero|pode (?:me )?mostrar)\b/.test(normalized) &&
    asksForAlternative(normalized)
  const requestsSelection = plan.presentationIntent === 'recommendation' &&
    (/^(?:quero|procuro|preciso de|busco)\b/.test(normalized) ||
      asksForProductSelection(normalized))
  if (requestsSelection || requestsAlternative) return false
  return (
    normalized.endsWith('?') ||
    /^(?:e )?(?:qual|quais|quanto|qto custa|como|o que|por que|(?:ainda )?tem estoque|esta disponivel)\b/.test(normalized) ||
    /^(?:me )?(?:informe|diga) (?:o preco|o estoque|a disponibilidade|a composicao|os ingredientes)\b/.test(normalized) ||
    (plan.presentationIntent === 'text' && hasFaqTopic(message) && !hasBudgetUpdate(extractBudget(message)) &&
      !/^(?:prefiro|ate|no maximo|na verdade|meu limite|orcamento)\b/.test(normalized))
  )
}

function splitComparisonStatement(part: string) {
  const text = normalize(part)
  const hypothetical = /(?:,?\s+)(?:e\s+)?(?:se|caso|sera que|supondo|suponha|(?:com\s+(?:um\s+)?)?orcamento hipotetico)\b/
  const direct = text.split(hypothetical, 1)[0]?.trim() ?? ''
  const updateStart = /(?:[,:]\s*(?:e\s+)?|\s+(?:(?:e|com)\s+)?)(?=(?:sem|ate|no maximo|(?:meu\s+)?(?:orcamento|limite)|na verdade|(?:agora\s+)?(?:quero|prefiro|procuro)|nao (?:quero|pode|deve|precisa|recomende|gostei|considere|use|tenho mais limite)|evitar|incompativel com|tem que|precisa|deve|obrigatoriamente|(?:(?:agora|ja)\s+)?pode (?:ter|conter|ser))\b)/g
  for (const marker of direct.matchAll(updateStart)) {
    const topic = direct.slice(0, marker.index)
    const statement = direct.slice(marker.index + marker[0].length)
    // In a contrast such as “compare com e sem X”, X describes the options.
    if (statement.startsWith('sem ') && !marker[0].includes(',') &&
      (/\bcom(?:\s+e)?$/.test(topic) || /\b(?:com|e|versus)\s+(?:o|a|um|uma|outro|outra)\b/.test(statement))) {
      continue
    }
    return { topic, statement }
  }
  return { topic: direct, statement: '' }
}

function messageParts(message: string) {
  const parts = message.split(/(?<=[.!?])\s+|(?<=;)\s*|,\s*(?=(?:e\s+)?(?:qual|quais|quanto|como|ser[aá] que|se eu)\b)|\s+e\s+(?=(?:(?:queria|quero) saber|se eu)\b)/i)
  return parts.flatMap((part) => isObjectionClause(normalize(part))
    ? part.split(/,\s*(?:(?:e|mas)\s+)?(?=(?:na verdade|at[eé]|no m[aá]ximo|(?:meu\s+)?limite|(?:meu\s+)?or[cç]amento|sem|n[aã]o pode|tem que|precisa)\b)/i)
    : part.split(/,\s*(?=(?:me )?mostre\b)/i))
    .map((part) => part.trim()).filter(Boolean)
}

function requestsNewSelection(normalized: string) {
  return resumesSearch(normalized) ||
    /^(?:(?:agora|por favor,?|entao)\s+)?(?:(?:me )?(?:indique|recomende)|(?:voce )?(?:pode|poderia) (?:me )?(?:indicar|recomendar|ajudar a escolher))\b/.test(normalized)
}

function contextStatement(message: string, vocabulary: ProductIntentVocabulary) {
  const statements: string[] = []
  const comparisonTopics: string[] = []
  const information: string[] = []
  const parts = messageParts(bindClaimVerification(message)).filter((part) => !isNonCommercialClause(part))
  const objections = readObjections(parts.map(normalize))
  for (const part of parts) {
    const normalized = normalize(part)
    if (asksForDiscount(normalized)) continue
    const plan = planChatGrounding(part, vocabulary)
    const startsWithSelection = /^(?:quero|procuro|preciso de|busco|prefiro|meu limite|na verdade)\b/.test(normalized) ||
      hasBudgetUpdate(extractBudget(part)) ||
      asksForProductSelection(normalized)
    if (isObjectionClause(normalized) && !startsWithSelection &&
      !rejectsReference(part) && explicitRejectedProductIds(part).size === 0) continue
    if (isInformational(part, plan) && !asksForCheaper(normalized) && !requestsNewSelection(normalized)) {
      information.push(part)
      continue
    }
    if (plan.presentationIntent === 'comparison') {
      const { topic, statement } = splitComparisonStatement(part)
      // The topic helps this turn's comparison. Only customer declarations enter the active history.
      comparisonTopics.push(topic)
      if (statement) statements.push(statement)
    } else {
      statements.push(part)
    }
  }
  const resumes = objections.alternative || statements.some((part) => requestsNewSelection(normalize(part)))
  const selects = comparisonTopics.length > 0 || resumes || statements.some((part) => {
    const normalized = normalize(part)
    return /^(?:quero|procuro|preciso de|busco)\b/.test(normalized) &&
      planChatGrounding(part, vocabulary).presentationIntent === 'recommendation'
  })
  return { statement: statements.join(' ').trim(), comparisonText: comparisonTopics.join(' ').trim(),
    information, objections, selects, resumes }
}

function goalChanged(goal: CommercialGoal, next: CommercialGoal) {
  const changesAttribute = (previous?: Need<string>, current?: Need<string>) => {
    if (!previous || !current || !('value' in current)) return false
    if (previous.origin === 'ambiguous') return next.explicitChange === true
    return 'value' in previous && previous.value !== current.value
  }
  return changesAttribute(goal.category, next.category) || changesAttribute(goal.objective, next.objective)
}

type SearchHold = 'pause' | 'rejection'

function startsNewSelection(goal: CommercialGoal, next: CommercialGoal, selects: boolean) {
  const hasScope = (next.category && 'value' in next.category) || (next.objective && 'value' in next.objective)
  return Boolean(hasScope && (next.explicitChange || (selects && goalChanged(goal, next))))
}

function searchHold(
  previous: SearchHold | undefined,
  turn: ReturnType<typeof contextStatement>,
  changedSelection: boolean,
): SearchHold | undefined {
  if (turn.objections.primary === 'pause') return 'pause'
  if (turn.resumes || changedSelection) return undefined
  if (turn.objections.topics.includes('product') && !turn.selects) return previous ?? 'rejection'
  return previous
}

function resolveActiveHistory<Preferences extends BudgetPreference, Needs extends DomainNeeds>(
  request: CustomerNeedsRequest<Preferences>,
  domain: CustomerNeedsDomain<Preferences, Needs>,
  current: ReturnType<typeof contextStatement>,
) {
  let goal: CommercialGoal = {}
  let history: CustomerNeedsRequest<Preferences>['history'][number][] = []
  let reset = false
  let budget: Need<number> = { origin: 'absent' }
  let revokedBudget = false
  let approximateBudget = false
  let unconfirmedBudget = false
  let hold: SearchHold | undefined
  for (let index = 0; index < request.history.length; index += 1) {
    const entry = request.history[index]
    if (entry?.role !== 'user') continue
    const entryContent = omitUnsupportedClaimDirectives(entry.content).message
    const turn = contextStatement(entryContent, domain.vocabulary)
    const ended = turn.objections.primary === 'stop'
    if (ended || changesTopic(entryContent)) {
      history = []
      goal = {}
      budget = { origin: 'absent' }
      revokedBudget = false
      approximateBudget = false
      unconfirmedBudget = false
      reset = true
      if (ended) {
        hold = undefined
        continue
      }
    }
    const { statement } = turn
    const pendingBudget = hasBudgetQuestion(budget, request.history[index - 1])
    const content = budgetAnswerStatement(statement, pendingBudget)
    const reply = request.history[index + 1]
    const next = domain.goal?.(content, undefined, reply?.role === 'assistant' ? reply.content : undefined) ?? {}
    const changed = goalChanged(goal, next)
    hold = searchHold(hold, turn, startsNewSelection(goal, next, turn.selects))
    if ((pendingBudget || unconfirmedBudget) && content === statement && isBudgetAnswerAttempt(statement)) {
      if (reply?.role === 'assistant' && matchesClarificationQuestion(reply.content, budgetQuestion)) history.push(reply)
      continue
    }
    if (!content) {
      // A comparison does not update the goal. Its reply still makes the
      // previous referent ambiguous if the next turn asks for an alternative.
      if (reply?.role === 'assistant' && planChatGrounding(entry.content, domain.vocabulary).presentationIntent === 'comparison') {
        history.push(reply)
      }
      continue
    }
    if (changed) {
      history = []
      goal = {}
      budget = { origin: 'absent' }
      revokedBudget = false
      approximateBudget = false
      unconfirmedBudget = false
      reset = true
    }
    goal = {
      category: resolveContextNeed(goal.category, next.category),
      objective: resolveContextNeed(goal.objective, next.objective),
    }
    const declaration = extractBudget(content)
    budget = updateHistoricalBudget(budget, declaration)
    if (hasBudgetUpdate(declaration)) {
      revokedBudget = declaration.revoked
      approximateBudget = declaration.approximate
    }
    // A question paired with a real ceiling can signal missing structured evidence.
    // The question supplies neither a historical value nor enough evidence to bind a short answer.
    if (declaration.value !== undefined || declaration.revoked) {
      unconfirmedBudget = (declaration.approximate && unconfirmedBudget) ||
        (declaration.value !== undefined && reply?.role === 'assistant' &&
          matchesClarificationQuestion(reply.content, budgetQuestion))
    }
    history.push({ ...entry, content })
    // Assistant content can only suggest a referent for a user's rejection.
    if (reply?.role === 'assistant') history.push(reply)
  }
  const next = domain.goal?.(current.statement, request.preferences) ?? {}
  const spoken = domain.goal?.(current.statement) ?? {}
  const changedGoal = changesTopic(request.message) || goalChanged(goal, next)
  return {
    history: changedGoal ? [] : history,
    budget: changedGoal ? { origin: 'absent' } as const : budget,
    revokedBudget: !changedGoal && revokedBudget,
    approximateBudget: !changedGoal && approximateBudget,
    unconfirmedBudget: !changedGoal && unconfirmedBudget,
    changedGoal,
    wasHeld: hold !== undefined,
    hold: searchHold(hold, current, startsNewSelection(goal, spoken, current.selects)),
    reset,
  }
}

function isCommercialContinuation(message: string, isPreferenceFollowUp: (message: string) => boolean) {
  const budget = extractBudget(message)
  const normalized = normalize(message)
  return (
    budget.revoked || (hasBudgetUpdate(budget) && (isCommercialUpdate(message) || budgetStatementStart.test(normalized))) ||
    clarificationReply(message) !== undefined ||
    ((isCommercialUpdate(message) || /^\p{L}[\p{L}\p{N}]*(?:\s+\p{L}[\p{L}\p{N}]*)?[.!?]?$/u.test(message.trim())) && isPreferenceFollowUp(message)) ||
    asksForAlternative(normalized) ||
    rejectsReference(message) ||
    resumesSearch(normalized) ||
    shortProductAnswer(message) !== undefined ||
    explicitRejectedProductIds(message).size > 0
  )
}

function hasHistoricalRecommendationIntent(
  request: CustomerNeedsRequest,
  vocabulary: ProductIntentVocabulary,
  isPreferenceFollowUp: (message: string) => boolean,
) {
  const previousUsers = request.history.filter(
    (message) => message.role === 'user',
  )
  for (let index = previousUsers.length - 1; index >= 0; index -= 1) {
    const content = previousUsers[index]?.content ?? ''
    const plan = planChatGrounding(content, vocabulary)
    if (plan.groundingRequirement === 'not_required') continue
    if (plan.presentationIntent === 'recommendation') return true
    if (!isCommercialContinuation(content, isPreferenceFollowUp) &&
      !(plan.groundingRequirement === 'product' && isPreferenceFollowUp(content))) return false
  }
  return false
}

function preserveHistoricalRecommendationIntent(
  request: CustomerNeedsRequest,
  currentPlan: ChatGroundingPlan,
  vocabulary: ProductIntentVocabulary,
  isPreferenceFollowUp: (message: string) => boolean,
  faqTopic: boolean,
  answersPendingBudget: boolean,
): ChatGroundingPlan {
  if (
    currentPlan.presentationIntent !== 'text' ||
    (currentPlan.groundingRequirement === 'not_required' && !currentPlan.undetermined && !answersPendingBudget) ||
    !request.message
  ) {
    return currentPlan
  }
  if (!hasHistoricalRecommendationIntent(request, vocabulary, isPreferenceFollowUp)) {
    return currentPlan
  }
  if (currentPlan.groundingRequirement === 'product') {
    return { ...currentPlan, presentationIntent: 'recommendation' }
  }
  if (!answersPendingBudget && !isCommercialContinuation(request.message, isPreferenceFollowUp)) return currentPlan
  return {
    groundingRequirement: faqTopic ? 'both' : 'product',
    presentationIntent: 'recommendation',
  }
}

export function explicitRejectedProductIds(message: string) {
  const normalized = normalize(message)
  const patterns = [
    /\b(?:nao\s+(?:quero|considere|use)|sem|continuo\s+sem\s+querer)\s+(?:mais\s+)?(?:o\s+)?produto\s+(?:id\s*)?(\d{1,6})\b/g,
    /\bnao\s+gostei\s+(?:mais\s+)?do\s+produto\s+(?:id\s*)?(\d{1,6})\b/g,
    /\bnao\s+recomende\s+(?:mais\s+)?(?:o\s+)?produto\s+(?:id\s*)?(\d{1,6})\b/g,
  ]
  return new Set(
    patterns.flatMap((pattern) =>
      Array.from(normalized.matchAll(pattern), (match) => Number(match[1])).filter(
        Number.isSafeInteger,
      ),
    ),
  )
}

function discardsRecommendation(message: string) {
  return rejectsReference(message) || messageParts(message).some((part) => {
    const { alternative, cheaper } = readObjections([normalize(part)])
    return alternative && !cheaper
  })
}

function rejectsReference(message: string) {
  return /\b(?:(?:n|nao) curti (?:esse|este|essa|esta)|nao quero(?: mais)? (?:esse|este|essa|esta)|nao gostei (?:desse|deste|dessa|desta))(?:\s+(?:produto|opcao|item|recomendacao)\b|[.!?,;]|$)/.test(normalize(message))
}

export function shortProductAnswer(message: string) {
  const id = normalize(message).match(/^(?:(?:e )?o )?produto (?:id )?(\d{1,6})[.!]?$/)?.[1]
  return id === undefined ? undefined : Number(id)
}

function answeredRejectionQuestion(previous: CustomerNeedsRequest['history'][number] | undefined) {
  return previous?.role === 'assistant' &&
    matchesClarificationQuestion(previous.content, rejectedProductQuestion)
}

type ReconsiderationReply =
  | { readonly kind: 'confirmed' | 'kept' | 'other' | 'delegated'; readonly productId: number }
  | { readonly kind: 'needs_id' }

export function prefersPreviousProduct(message: string) {
  return /^prefiro (?:o|a) anterior[.!]?$/.test(normalize(message))
}

export function reconsiderationQuestion(id: number) {
  return 'Você quer reconsiderar o produto ' + id + ', que havia descartado, ou se refere a outra opção?'
}

function rejectedBeforeAlternative(
  history: CustomerNeedsRequest['history'],
  resolveReference?: (message: string) => number | undefined,
) {
  const user = history.at(-2)
  const answer = history.at(-1)
  if (user?.role !== 'user' || answer?.role !== 'assistant' ||
      !readObjections([normalize(user.content)]).alternative) return undefined
  const prior = history.at(-4)
  const ids = explicitRejectedProductIds(user.content)
  const [rejectedId, ...others] = ids.size === 0 && prior?.role === 'user'
    ? explicitRejectedProductIds(prior.content) : ids
  if (rejectedId === undefined || others.length > 0) return undefined
  const alternativeId = resolveReference?.(answer.content)
  return alternativeId !== undefined && alternativeId !== rejectedId ? { rejectedId, alternativeId } : undefined
}

function reconsiderationReply(
  statement: string,
  history: CustomerNeedsRequest['history'],
  rejected: ReadonlySet<number>,
  resolveReference?: (message: string) => number | undefined,
): ReconsiderationReply | undefined {
  const text = normalize(statement)
  const named = /^(?:sim[, ]+)?quero reconsiderar (?:o )?produto (?:id )?(\d{1,6})[.!]?$/.exec(text)?.[1]
  if (named !== undefined) {
    const productId = Number(named)
    return rejected.has(productId) ? { kind: 'confirmed', productId } : { kind: 'needs_id' }
  }
  const refersToRejected = /^sim[, ]+(?:aquele|aquela|o produto) que descartei[.!]?$/.test(text)
  const previousUser = history.at(-2)
  const question = history.at(-1)
  if (previousUser?.role === 'user' && prefersPreviousProduct(previousUser.content) && question?.role === 'assistant') {
    const candidate = rejectedBeforeAlternative(history.slice(0, -2), resolveReference)
    const productId = candidate?.rejectedId
    if (productId !== undefined && rejected.has(productId) &&
        matchesClarificationQuestion(question.content, reconsiderationQuestion(productId))) {
      if (refersToRejected) return { kind: 'confirmed', productId }
      if (/^nao[, ]+continuo sem querer (?:o )?produto (?:id )?\d+[.!]?$/.test(text) ||
          /^nao[.!]?$/.test(text)) return { kind: 'kept', productId }
      if (/^nao[, ]+(?:eu )?estava falando de outra opcao[.!]?$/.test(text)) return { kind: 'other', productId }
      if (clarificationReply(statement) === 'delegated') return { kind: 'delegated', productId }
      if (/^sim[.!?]?$/.test(text)) return { kind: 'needs_id' }
    }
  }
  return refersToRejected ? { kind: 'needs_id' } : undefined
}

function resolveRejectedProducts(
  statement: string,
  history: CustomerNeedsRequest['history'],
  changedGoal: boolean,
  recommendationIds: readonly number[],
  resolveReference?: (assistantMessage: string) => number | undefined,
) {
  const inferred = new Set<number>()
  let unresolvedRejection = false
  let lastRejectionEstablished = false
  for (let index = 0; index < history.length; index += 1) {
    const entry = history[index]
    if (entry?.role !== 'user') continue
    const reconsideration = reconsiderationReply(entry.content, history.slice(0, index), inferred, resolveReference)
    if (reconsideration?.kind === 'confirmed') inferred.delete(reconsideration.productId)
    const ids = explicitRejectedProductIds(entry.content)
    const previous = history[index - 1]
    const followsKnownRejection = lastRejectionEstablished
    if (unresolvedRejection && answeredRejectionQuestion(previous)) {
      const answer = shortProductAnswer(entry.content)
      if (answer !== undefined) ids.add(answer)
      if (ids.size === 1) unresolvedRejection = false
    }
    for (const id of ids) inferred.add(id)
    if (ids.size > 0) {
      lastRejectionEstablished = true
      continue
    }
    if (!discardsRecommendation(entry.content)) {
      const reply = history[index + 1]
      if (reply?.role === 'assistant' && resolveReference?.(reply.content) !== undefined &&
        (asksForProductSelection(normalize(entry.content)) || resumesSearch(normalize(entry.content)))) {
        lastRejectionEstablished = false
      }
      continue
    }
    const id = previous?.role === 'assistant' ? resolveReference?.(previous.content) : undefined
    if (id !== undefined) {
      inferred.add(id)
      lastRejectionEstablished = rejectsReference(entry.content) && !asksForAlternative(normalize(entry.content))
    } else if (!followsKnownRejection || rejectsReference(entry.content)) {
      unresolvedRejection = true
    }
    if (!rejectsReference(entry.content) || unresolvedRejection) lastRejectionEstablished = false
  }
  const reconsideration = reconsiderationReply(statement, history, inferred, resolveReference)
  if (reconsideration?.kind === 'confirmed') inferred.delete(reconsideration.productId)
  const candidate = prefersPreviousProduct(statement) && !unresolvedRejection
    ? rejectedBeforeAlternative(history, resolveReference) : undefined
  const reconsiderationCandidate = candidate && inferred.has(candidate.rejectedId) &&
    recommendationIds.every((id) => id === candidate.alternativeId) ? candidate.rejectedId : undefined
  const declared = explicitRejectedProductIds(statement)
  const previous = history.at(-1)
  if (unresolvedRejection && answeredRejectionQuestion(previous)) {
    const answer = shortProductAnswer(statement)
    if (answer !== undefined) declared.add(answer)
    if (declared.size === 1) unresolvedRejection = false
  }
  if (!changedGoal && discardsRecommendation(statement)) {
    const id = recommendationIds.length === 1
      ? recommendationIds[0]
      : recommendationIds.length === 0 && previous?.role === 'assistant'
        ? resolveReference?.(previous.content)
        : undefined
    if (id !== undefined) inferred.add(id)
    else if (declared.size === 0 &&
      (!lastRejectionEstablished || recommendationIds.length > 0 || rejectsReference(statement))) unresolvedRejection = true
  }
  return {
    declared: [...declared],
    inferred: [...inferred].filter((id) => !declared.has(id)),
    unresolvedRejection,
    ...(reconsideration ? { reconsideration } : {}),
    ...(reconsiderationCandidate === undefined ? {} : { reconsiderationCandidate }),
  }
}

export function interpretCustomerNeeds<Preferences extends BudgetPreference, Needs extends DomainNeeds>(
  received: CustomerNeedsRequest<Preferences>,
  domain: CustomerNeedsDomain<Preferences, Needs>,
  resolveReference?: (assistantMessage: string) => number | undefined,
): CustomerNeeds<Needs> {
  const currentMessage = omitUnsupportedClaimDirectives(received.message)
  const request = currentMessage.removed ? { ...received, message: currentMessage.message } : received
  const messagePlan = planChatGrounding(request.message, domain.vocabulary)
  const rawPlan = messagePlan.groundingRequirement === 'faq' ||
    (request.cart.length === 0 && request.preferences === undefined)
    ? messagePlan
    : planChatGrounding(request.message, domain.vocabulary, true)
  const current = contextStatement(request.message, domain.vocabulary)
  const { statement: declaredStatement, comparisonText, information, objections, selects } = current
  const { history, budget: historicalBudget, revokedBudget, approximateBudget, unconfirmedBudget, changedGoal, reset, hold, wasHeld } =
    resolveActiveHistory(request, domain, current)
  const interrupted = objections.primary === 'stop'
  const paused = hold === 'pause' && !interrupted
  const rejectionHeld = hold === 'rejection' && !interrupted
  const objectionAction = decideObjection(objections, { paused, rejectionHeld, selects, information: information.length > 0 })
  const informationalText = information.join(' ')
  const pendingBudget = hasBudgetQuestion(historicalBudget, request.history.at(-1), request.preferences?.maxPrice)
  const statement = budgetAnswerStatement(declaredStatement, pendingBudget)
  const asksForRationale = /^por que\b.*\b(?:sua|essa|esta)\b.*\brecomendacao\b/.test(normalize(request.message))
  const currentPlan: ChatGroundingPlan = !statement && !asksForRationale && rawPlan.presentationIntent === 'recommendation'
    ? { ...rawPlan, presentationIntent: 'text' }
    : rawPlan
  const scopedRequest = { ...request, message: statement, history }
  const suppliedIds = request.recommendationContext?.productIds ?? []
  const staleReference = reset && suppliedIds.length === 1 &&
    !history.some(({ role, content }) => role === 'assistant' && resolveReference?.(content) === suppliedIds[0])
  const recommendationIds = changedGoal || interrupted || staleReference ? [] : suppliedIds
  const needsBudgetClarification = (pendingBudget || unconfirmedBudget) && isBudgetAnswerAttempt(statement)
  const plan: ChatGroundingPlan = objectionAction === 'stop' || objectionAction === 'pause' || objectionAction === 'acknowledge'
    ? { presentationIntent: 'text', groundingRequirement: 'not_required' }
    : objectionAction === 'inform' || objectionAction === 'explain'
      ? {
          presentationIntent: 'text',
          groundingRequirement: objections.topics.includes('freight') || objections.topics.includes('discount')
            ? 'faq' : informationalText ? planChatGrounding(informationalText, domain.vocabulary).groundingRequirement : 'not_required',
        }
    : objectionAction === 'alternative' && objections.cheaper
      ? { presentationIntent: 'recommendation', groundingRequirement: hasFaqIntent(informationalText) ? 'both' : 'product' }
    : resumesSearch(normalize(statement)) ||
      (wasHeld && current.resumes && !objections.alternative && currentPlan.presentationIntent === 'text')
      ? { presentationIntent: 'recommendation', groundingRequirement: 'product' }
    : preserveHistoricalRecommendationIntent(
        scopedRequest, currentPlan, domain.vocabulary,
        (message) => domain.isPreferenceFollowUp(message), hasFaqIntent(request.message), needsBudgetClarification,
      )
  const currentBudget = extractBudget(statement)
  const structuredBudget = request.preferences?.maxPrice
  const historicalCeiling = budgetCeiling(historicalBudget)
  const statedLimit = currentBudget.approximate && currentBudget.value !== undefined
    ? Math.min(currentBudget.value, historicalCeiling ?? Infinity)
    : currentBudget.value
  const budgetEvidenceMissing = unconfirmedBudget && (currentBudget.value === undefined || currentBudget.approximate) && !currentBudget.revoked &&
    (structuredBudget === undefined || structuredBudget !== needValue(historicalBudget))
  const conflicts = structuredBudget !== undefined &&
    (currentBudget.revoked ||
      (currentBudget.value !== undefined
        ? structuredBudget !== currentBudget.value
        : revokedBudget || (historicalCeiling !== undefined && structuredBudget !== historicalCeiling)))
  const budget: Need<number> = currentBudget.ambiguous || conflicts ||
      (!currentBudget.revoked && historicalBudget.origin === 'ambiguous' && (currentBudget.value === undefined || currentBudget.approximate))
    ? {
        origin: 'ambiguous',
        conservativeValue: lowestBudget(structuredBudget, statedLimit, currentBudget.conservativeValue,
          currentBudget.revoked ? undefined : historicalCeiling),
      }
    : currentBudget.approximate && statedLimit !== undefined
      ? { origin: 'inferred', value: Math.min(statedLimit, structuredBudget ?? Infinity) }
    : structuredBudget !== undefined || statedLimit !== undefined
      ? needFrom(structuredBudget ?? statedLimit)
      : currentBudget.revoked ? { origin: 'absent' } : historicalBudget
  const { unresolvedRejection, ...exclusions } =
    resolveRejectedProducts(statement, history, changedGoal, recommendationIds, resolveReference)

  const intent = plan.presentationIntent === 'text'
    ? {
        origin: 'inferred' as const,
        value: plan.groundingRequirement === 'not_required' ? 'conversation' as const : 'informational' as const,
      }
    : {
        origin: currentPlan.presentationIntent === 'text' ? 'inferred' as const : 'declared' as const,
        value: plan.presentationIntent,
      }

  return {
    intent,
    explainRecommendation: asksForRationale,
    plan,
    budget,
    objection: { interpretation: objections, action: objectionAction, information },
    exclusions,
    context: {
      interrupted, paused, rejectionHeld, changedGoal, unresolvedRejection, recommendationIds, history,
      budgetAnswerConfirmed: statement !== declaredStatement,
      budgetEvidenceMissing,
      budgetApproximate: budget.origin === 'inferred' && (currentBudget.value === undefined ? approximateBudget : currentBudget.approximate),
    },
    domain: domain.interpret(
      {
        ...scopedRequest,
        message: currentBudget.revoked || clarificationReply(statement) ? '' : statement,
        history: history.filter(({ role, content }) =>
          role !== 'user' || !(budgetRevocation.test(normalize(content)) || clarificationReply(content)),
        ),
      },
      changedGoal ? undefined : comparisonText,
    ),
  }
}
