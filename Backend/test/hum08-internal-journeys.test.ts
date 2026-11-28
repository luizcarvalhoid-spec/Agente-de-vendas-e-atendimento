import assert from 'node:assert/strict'
import test from 'node:test'

import { shortProductFact } from '../src/agent/chat-grounding-planner.js'
import { createChatResponseComposer, formatCommercialCents } from '../src/agent/chat-response-composer.js'
import { decideClarification, type ClarificationIssue } from '../src/agent/clarification-strategy.js'
import { createConversationLanguage, matchesClarificationQuestion, recommendationSubject } from '../src/agent/conversation-language.js'
import {
  budgetQuestion, interpretCustomerNeeds, needValue,
  type CustomerNeeds, type CustomerNeedsDomain, type CustomerNeedsRequest, type DomainNeeds,
} from '../src/agent/customer-needs.js'
import { cheaperPriceCeiling } from '../src/agent/objection-strategy.js'
import { apparelDomain, apparelIssues, apparelReturns, electronicsDomain, electronicsIssues, electronicsReturns } from './fixtures/hum08-domains.js'
import { papelariaConsultation, papelariaCustomerDomain } from './fixtures/papelaria-customer-needs.js'
import { papelariaFaqDocuments, papelariaResponseProfile } from './fixtures/papelaria-response-profile.js'

const history = (...turns: readonly (readonly [string, string])[]): CustomerNeedsRequest['history'] =>
  turns.flatMap(([content, reply]) => [{ role: 'user', content }, { role: 'assistant', content: reply }])

interface Candidate { readonly id: number; readonly name: string; readonly priceCents: number; readonly stock: number }

interface InternalFixture<Needs extends DomainNeeds, Item extends Candidate> {
  readonly id: string
  readonly domain: CustomerNeedsDomain<{ maxPrice?: number }, Needs>
  readonly items: readonly Item[]
  readonly accepts: (needs: Needs, item: Item) => boolean
  readonly issues: (needs: Needs) => readonly ClarificationIssue[]
  readonly verifyComplete: (needs: Needs) => void
  readonly messages: {
    readonly complete: string; readonly incomplete: string; readonly purposeAnswer: string; readonly goalChange: string
    readonly unverified: string; readonly conflictBudget: string
  }
  readonly initialBudget: number
  readonly reducedBudget: number
  readonly policy: {
    readonly composer: ReturnType<typeof createChatResponseComposer>
    readonly question: string; readonly sources: readonly string[]; readonly verifiedNotice: RegExp
  }
}

function evaluateInternalFixture<Needs extends DomainNeeds, Item extends Candidate>(fixture: InternalFixture<Needs, Item>) {
  const { id, domain, items, messages, initialBudget, reducedBudget, policy } = fixture
  const read = (message: string, past: CustomerNeedsRequest['history'] = []) =>
    interpretCustomerNeeds({ message, history: past, cart: [] }, domain,
      (reply) => recommendationSubject(reply, items))
  const decide = (needs: CustomerNeeds<Needs>, message: string) => decideClarification({
    issues: fixture.issues(needs.domain), message, plan: needs.plan, history: needs.context.history,
  })
  const candidates = (needs: CustomerNeeds<Needs>, authorized: readonly number[], maxPrice?: number) => {
    // These are the fixture's inputs and acceptance predicate, not a store tool or ranker.
    const rejected = [...needs.exclusions.declared, ...needs.exclusions.inferred]
    const limit = maxPrice ?? needValue(needs.budget) ?? Infinity
    return items.filter((item) => authorized.includes(item.id) && !rejected.includes(item.id) &&
      item.stock > 0 && item.priceCents <= limit * 100 && fixture.accepts(needs.domain, item))
  }
  const language = createConversationLanguage()
  const first = items[0]!
  const recommended = language.recommendation(first.name)
  const prior = history([messages.complete, recommended])

  test(id + '.01 complete need, local candidates and facts', () => {
    const needs = read(messages.complete)
    assert.equal(needs.plan.presentationIntent, 'recommendation')
    assert.deepEqual(needs.budget, { origin: 'declared', value: initialBudget })
    fixture.verifyComplete(needs.domain)
    assert.equal(decide(needs, messages.complete).action, 'search')
    assert.deepEqual(candidates(needs, [1, 2, 3, 4, 5]).map(({ id }) => id), [1, 2])
    assert.equal(candidates(needs, [2])[0]?.id, 2)
    assert.deepEqual(candidates(needs, [])[0], undefined)
    assert.ok(first.priceCents > 0 && first.stock > 0)
  })

  test(id + '.02 missing purpose and contextual clarification', () => {
    const incomplete = read(messages.incomplete)
    assert.equal(incomplete.domain.objective.origin, 'absent')
    const question = decide(incomplete, messages.incomplete)
    assert.equal(question.action, 'ask')
    assert.equal(question.issue.attribute, 'purpose')
    assert.ok(question.issue.question)
    const rendered = language.question(question.issue.question)
    assert.equal((rendered.match(/\?/g) ?? []).length, 1)
    const followUp = read(messages.purposeAnswer, history([messages.incomplete, rendered]))
    assert.ok(needValue(followUp.domain.objective))
  })

  test(id + '.03 temporary cheaper ceiling keeps the declared budget and mandatory fit', () => {
    const needs = read('Tem um mais em conta?', prior)
    assert.equal(needs.objection.action, 'alternative')
    assert.equal(needs.objection.interpretation.cheaper, true)
    const reference = recommendationSubject(recommended, items)
    assert.equal(reference, first.id)
    const ceiling = cheaperPriceCeiling(first.priceCents, needValue(needs.budget))
    assert.equal(ceiling, (first.priceCents - 1) / 100)
    assert.deepEqual(candidates(needs, [1, 2, 3, 4], ceiling).map(({ id }) => id), [2])
    assert.deepEqual(needs.budget, { origin: 'inferred', value: initialBudget })
  })

  test(id + '.04 mandatory need cannot be delegated', () => {
    const needs = read(messages.unverified)
    const decision = decide(needs, messages.unverified)
    assert.equal(decision.action, 'ask')
    assert.equal(decision.issue.priority, 'restriction')
    assert.ok(decision.issue.question)
    const reply = 'Pode escolher pra mim.'
    const unresolved = read(reply, history([messages.unverified, language.question(decision.issue.question)]))
    assert.equal(decide(unresolved, reply).action, 'explain')
    assert.ok(fixture.issues(unresolved.domain).some(({ priority }) => priority === 'restriction'))
  })

  test(id + '.05 correction, hypothetical budget and explicit change of scope', () => {
    const hypothetical = 'Será que até R$ 200 seria suficiente?'
    assert.equal(needValue(read(hypothetical, prior).budget), initialBudget)
    const correction = 'Até R$ ' + reducedBudget + '.'
    const update = read(correction, [...prior, ...history([hypothetical, 'É uma hipótese.'])])
    assert.deepEqual(update.budget, { origin: 'declared', value: reducedBudget })
    assert.deepEqual(candidates(update, [1, 2]).map(({ id }) => id), [2])
    const changed = read(messages.goalChange, prior)
    assert.equal(changed.context.changedGoal, true)
    assert.equal(changed.budget.origin, 'absent')
  })

  test(id + '.06 colloquial rejection and authorized alternative', () => {
    const variant = createConversationLanguage(prior).recommendation(first.name)
    assert.notEqual(variant, recommended)
    const withVariant = history([messages.complete, variant])
    const rejection = read('N curti esse.', withVariant)
    assert.equal(rejection.objection.action, 'acknowledge')
    assert.deepEqual(rejection.exclusions.inferred, [1])
    const next = read('Me mostre outra opção.', [...withVariant, ...history(['N curti esse.', 'Vou deixar a opção de fora.'])])
    assert.equal(next.objection.action, 'alternative')
    assert.equal(decide(next, 'Me mostre outra opção.').action, 'search')
    assert.deepEqual(candidates(next, [1, 2]).map(({ id }) => id), [2])
    assert.deepEqual(candidates(next, [1]), [])
  })

  test(id + '.07 price objection and uncertainty do not change the commercial decision', () => {
    const price = read('Tá caro pra mim.', prior)
    assert.equal(price.objection.action, 'acknowledge')
    assert.equal(price.objection.interpretation.primary, 'price')
    assert.equal(needValue(price.budget), initialBudget)
    const uncertain = read('Não tenho certeza se é adequado para mim.', prior)
    assert.equal(uncertain.objection.action, 'inform')
    assert.deepEqual(uncertain.exclusions.inferred, [])
    assert.doesNotMatch(language.reply('price'), /garant|compre|desconto/i)
  })

  test(id + '.08 informational intent and sourced demonstrative policy', () => {
    assert.equal(shortProductFact('Qto custa?'), 'price')
    assert.equal(read(policy.question, prior).plan.presentationIntent, 'text')
    const result = policy.composer.faq(policy.question, policy.sources)
    assert.equal(result.status, 'complete')
    assert.deepEqual(result.sourceIds, policy.sources)
    assert.match(result.message, policy.verifiedNotice)
  })

  test(id + '.09 comparison uses only available fixture facts', () => {
    const needs = read('Compare os produtos 1 e 2.', prior)
    assert.equal(needs.plan.presentationIntent, 'comparison')
    const [a, b] = candidates(needs, [1, 2, 4])
    assert.ok(a && b)
    const fact = (item: Item) => item.name + ' custa ' + formatCommercialCents(item.priceCents) + '.'
    assert.equal(language.comparison([fact(a), fact(b)]), [fact(a), fact(b)].join(' '))
    assert.deepEqual(candidates(needs, [2, 4]).map(({ id }) => id), [2])
  })

  test(id + '.10 a short budget reply survives both clarification wordings', () => {
    for (const wording of budgetQuestion) {
      const rendered = language.withSupportingText('O limite ainda está em aberto.', wording)
      assert.equal(matchesClarificationQuestion(rendered, budgetQuestion), true)
      const before = history([messages.conflictBudget, rendered])
      const reply = reducedBudget + ' reais.'
      const exact = read(reply, before)
      assert.deepEqual(exact.budget, { origin: 'declared', value: reducedBudget })
      const later = read('Me mostre uma recomendação.', [...before, ...history([reply, 'Limite anotado.'])])
      assert.deepEqual(later.budget, { origin: 'inferred', value: reducedBudget })
    }
  })

  test(id + '.11 pause, continuation, resume and closure', () => {
    const pause = 'Blz, vejo depois.'
    assert.equal(read(pause, prior).objection.action, 'pause')
    const paused = [...prior, ...history([pause, language.reply('pause')])]
    const complement = 'Até R$ ' + reducedBudget + '.'
    assert.equal(read(complement, paused).objection.action, 'pause')
    const resumed = read('Quero retomar a busca.', [...paused, ...history([complement, language.reply('pause')])])
    assert.equal(resumed.context.paused, false)
    assert.deepEqual(candidates(resumed, [1, 2]).map(({ id }) => id), [2])
    const stop = 'Não quero comprar.'
    assert.equal(read(stop, paused).objection.action, 'stop')
    const later = read('Quero retomar a busca.', [...paused, ...history([stop, language.reply('stop')])])
    assert.equal(later.budget.origin, 'absent')
  })

  test(id + '.12 name mentions, unresolved requirements and unverifiable policies do not supply evidence', () => {
    assert.equal(recommendationSubject('Nome citado: ' + first.name + '.', items), undefined)
    const past = history([messages.unverified, recommended])
    const needs = read('Tanto faz msm.', past)
    assert.equal(decide(needs, 'Tanto faz msm.').action, 'explain')
    const unverified = policy.composer.faq(policy.question, ['faq-999'])
    assert.equal(unverified.status, 'unable_to_verify')
    assert.deepEqual(unverified.sourceIds, [])
  })
}

evaluateInternalFixture({
  id: 'h8.papelaria', domain: papelariaCustomerDomain,
  items: [
    { id: 1, name: 'Horizonte A5 Pautado', format: 'a5', priceCents: 4500, stock: 3 },
    { id: 2, name: 'Horizonte A5 Liso', format: 'a5', priceCents: 3800, stock: 2 },
    { id: 3, name: 'Horizonte A4', format: 'a4', priceCents: 3500, stock: 3 },
    { id: 4, name: 'Horizonte A5 Costurado', format: 'a5', priceCents: 3000, stock: 0 },
    { id: 5, name: 'Horizonte A5 Capa Dura', format: 'a5', priceCents: 6500, stock: 3 },
  ],
  accepts: (state, item) => needValue(state.objective) === 'estudo' && needValue(state.restrictions.format) === item.format,
  issues: (state) => papelariaConsultation(state).issues,
  verifyComplete: (state) => {
    assert.equal(needValue(state.category), 'caderno')
    assert.equal(needValue(state.objective), 'estudo')
    assert.equal(needValue(state.restrictions.format), 'a5')
    assert.equal(needValue(state.preferences.paper), 'pautada')
  },
  messages: {
    complete: 'Quero um caderno para estudo. Tem que ser formato A5. Prefiro folha pautada. Até R$ 55.',
    incomplete: 'Quero um caderno.', purposeAnswer: 'Para estudo.', goalChange: 'Agora quero um caderno para desenho.',
    unverified: 'Quero um caderno para estudo. Tem que ser formato A4 e tem que ser formato A5.',
    conflictBudget: 'Quero um caderno para estudo. Tem que ser formato A5. Até R$ 40 ou até R$ 55.',
  },
  initialBudget: 55, reducedBudget: 40,
  policy: {
    composer: createChatResponseComposer(papelariaResponseProfile, papelariaFaqDocuments),
    question: 'Qual o valor do frete padrão e quando há frete grátis?',
    sources: ['faq-701', 'faq-702'],
    verifiedNotice: /A partir de R\$ 80,00/,
  },
})

evaluateInternalFixture({
  id: 'h8.eletronicos', domain: electronicsDomain,
  items: [
    { id: 1, name: 'Carregador Circuito 100 W', purpose: 'notebook', connector: 'usb-c', watts: 100, priceCents: 12900, stock: 4 },
    { id: 2, name: 'Carregador Circuito 65 W', purpose: 'notebook', connector: 'usb-c', watts: 65, priceCents: 9900, stock: 2 },
    { id: 3, name: 'Carregador Circuito 30 W', purpose: 'telefone', connector: 'usb-c', watts: 30, priceCents: 6500, stock: 8 },
    { id: 4, name: 'Carregador Circuito 67 W', purpose: 'notebook', connector: 'usb-c', watts: 67, priceCents: 8900, stock: 0 },
    { id: 5, name: 'Fonte Circuito 90 W', purpose: 'notebook', connector: 'barril', watts: 90, priceCents: 7900, stock: 7 },
  ],
  accepts: (state, item) => needValue(state.objective) === item.purpose &&
    needValue(state.restrictions.connector) === item.connector && (needValue(state.restrictions.minWatts) ?? Infinity) <= item.watts,
  issues: (state) => state.restrictions.connector.origin === 'ambiguous' ? [electronicsIssues.constraint]
    : needValue(state.objective) === undefined ? [electronicsIssues.purpose] : [],
  verifyComplete: (state) => {
    assert.equal(needValue(state.category), 'carregador')
    assert.equal(needValue(state.objective), 'notebook')
    assert.equal(needValue(state.restrictions.connector), 'usb-c')
    assert.equal(needValue(state.restrictions.minWatts), 65)
    assert.equal(needValue(state.preferences.compact), true)
  },
  messages: {
    complete: 'Quero um carregador para notebook. Precisa ter conector USB-C e fornecer no mínimo 65 W. Prefiro compacto. Até R$ 150.',
    incomplete: 'Quero um carregador.', purposeAnswer: 'Para notebook.', goalChange: 'Agora quero um carregador para telefone.',
    unverified: 'Quero um carregador para notebook. Precisa ter conector magnético.',
    conflictBudget: 'Quero um carregador para notebook. Até R$ 100 ou até R$ 150.',
  },
  initialBudget: 150, reducedBudget: 100,
  policy: {
    composer: createChatResponseComposer(electronicsReturns.profile, [electronicsReturns.document]),
    question: 'Como é a troca de conector?', sources: [electronicsReturns.document.sourceId],
    verifiedNotice: /conferência do encaixe.*não registra devoluções reais/,
  },
})

evaluateInternalFixture({
  id: 'h8.vestuario', domain: apparelDomain,
  items: [
    { id: 1, name: 'Trama Ampla', purpose: 'trilha', size: 'm', material: 'algodao', priceCents: 8900, stock: 4 },
    { id: 2, name: 'Trama Regular', purpose: 'trilha', size: 'm', material: 'poliester', priceCents: 6900, stock: 2 },
    { id: 3, name: 'Trama Térmica', purpose: 'trilha', size: 'm', material: 'la', priceCents: 4300, stock: 8 },
    { id: 4, name: 'Trama Leve', purpose: 'trilha', size: 'm', material: 'algodao', priceCents: 5900, stock: 0 },
    { id: 5, name: 'Trama Extra', purpose: 'trilha', size: 'g', material: 'algodao', priceCents: 7900, stock: 5 },
  ],
  accepts: (state, item) => needValue(state.objective) === item.purpose &&
    needValue(state.restrictions.size) === item.size && needValue(state.restrictions.excludedMaterial) !== item.material,
  issues: (state) => state.restrictions.excludedMaterial.origin === 'ambiguous' ? [apparelIssues.constraint]
    : needValue(state.objective) === undefined ? [apparelIssues.purpose] : [],
  verifyComplete: (state) => {
    assert.equal(needValue(state.category), 'camiseta')
    assert.equal(needValue(state.objective), 'trilha')
    assert.equal(needValue(state.restrictions.size), 'm')
    assert.equal(needValue(state.restrictions.excludedMaterial), 'la')
    assert.equal(needValue(state.preferences.fit), 'amplo')
  },
  messages: {
    complete: 'Quero uma camiseta para trilha. Tamanho obrigatório M, sem material lã. Prefiro corte amplo. Até R$ 100.',
    incomplete: 'Quero uma camiseta.', purposeAnswer: 'Para trilha.', goalChange: 'Agora quero uma camiseta para treino.',
    unverified: 'Quero uma camiseta para trilha, sem material desconhecido.',
    conflictBudget: 'Quero uma camiseta para trilha. Até R$ 70 ou até R$ 100.',
  },
  initialBudget: 100, reducedBudget: 70,
  policy: {
    composer: createChatResponseComposer(apparelReturns.profile, [apparelReturns.document]),
    question: 'Como funciona a troca de tamanho?', sources: [apparelReturns.document.sourceId],
    verifiedNotice: /disponibilidade da numeração.*não confirma uma troca real/,
  },
})
