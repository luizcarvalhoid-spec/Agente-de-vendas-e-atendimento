import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { createChatResponseComposer } from '../src/agent/chat-response-composer.js'
import { interpretCustomerNeeds, resolveContextValueEntries } from '../src/agent/customer-needs.js'
import { hidrasplashCustomerDomain, translateHidrasplashNeeds } from '../src/agent/hidrasplash-customer-needs.js'
import { matchRationalePreference, readRationalePreferenceUpdate } from '../src/agent/hidrasplash-rationale-preferences.js'
import { hidrasplashResponseProfile } from '../src/agent/hidrasplash-response-profile.js'
import { createProductSearchIndex } from '../src/agent/tools/product-tools.js'
import { loadCatalogRepository } from '../src/catalog/catalog-repository.js'

const catalog = await loadCatalogRepository({
  catalogRoot: fileURLToPath(new URL('../content/catalog', import.meta.url)),
  productsFile: fileURLToPath(new URL('../content/catalog/products.json', import.meta.url)),
})
const index = createProductSearchIndex(catalog.listAll())

function product(id: number) {
  const item = catalog.findById(id)
  assert.ok(item)
  return item
}

const initial = 'Quero shampoo anticaspa para couro oleoso com frescor, até R$ 50.'
const history = [
  { role: 'user', content: initial },
  { role: 'assistant', content: 'Vou supor que você pediu fragrância intensa e teto de R$ 200.' },
] as const

function presentation(message: string, previous: typeof history | [] = history) {
  const request = { message, cart: [], history: previous }
  return translateHidrasplashNeeds(interpretCustomerNeeds(request, hidrasplashCustomerDomain), request, index).presentation
}

test('keeps individual origin and recency while preserving unrelated preferences', () => {
  assert.deepEqual(resolveContextValueEntries([{ add: ['a', 'b'] }, { add: ['b'] }], { add: ['a', 'c'] }), [
    { value: 'a', origin: 'declared', turn: 2 },
    { value: 'b', origin: 'inferred', turn: 1 },
    { value: 'c', origin: 'declared', turn: 2 },
  ])
  const context = presentation('Mudei: meu limite agora é R$ 47 e prefiro limpeza mais intensa.')
  assert.deepEqual(context.preferenceEvidence, [
    { value: 'freshness', origin: 'inferred', turn: 0 },
    { value: 'cleansing-intense', origin: 'declared', turn: 1 },
  ])
  assert.equal(context.searchInput.maxPrice, 47)
  const reasons = hidrasplashResponseProfile.presentation.recommendationReasons(product(9), context)
  assert.match(reasons.primary.join(' '), /couro cabeludo.*oleosidade.*preferência por limpeza intensa/)
  assert.match(reasons.secondary.join(' '), /objetivo anticaspa.*preferência por frescor/)
})

test('keeps replacement, negation, ambiguity, goal reset and budget revocation out of the rationale', () => {
  assert.deepEqual(presentation('Prefiro limpeza intensa em vez de frescor, até R$ 47.').preferenceEvidence.map(({ value }) => value), ['cleansing-intense'])
  assert.deepEqual(presentation('Não prefiro frescor, prefiro limpeza intensa, até R$ 47.').preferenceEvidence.map(({ value }) => value), ['cleansing-intense'])
  assert.deepEqual(presentation('Prefiro limpeza suave ou intensa, até R$ 47.').preferenceEvidence.map(({ value }) => value), ['freshness'])
  assert.deepEqual(readRationalePreferenceUpdate('Prefiro cítrico ou herbal.', []).add, [])
  assert.deepEqual(readRationalePreferenceUpdate('Prefiro limpeza intensa em vez de frescor e também prefiro cítrico.', []), {
    add: ['cleansing-intense', 'citrus'], revoke: ['freshness'],
  })
  const newGoal = presentation('Agora quero um sabonete corporal, até R$ 30.')
  assert.deepEqual(newGoal.preferenceEvidence, [])
  assert.equal(newGoal.searchInput.category, 'sabonetes')
  assert.equal(presentation('Sem limite de orçamento.').searchInput.maxPrice, undefined)
})

test('grounds function and sensation in the corresponding canonical field', () => {
  const intense = product(9)
  const gentle = catalog.listAll().find(({ variant }) => variant.profile === 'limpeza-suave')
  assert.ok(gentle)
  const nutrition = product(26)
  const floral = product(16)
  assert.match(matchRationalePreference(intense, 'cleansing-intense') ?? '', /limpeza intensa/)
  for (const key of ['nutrition-intense', 'fragrance-intense', 'freshness-intense']) {
    assert.equal(matchRationalePreference(intense, key), undefined, key)
  }
  assert.match(matchRationalePreference(nutrition, 'nutrition-intense') ?? '', /nutrição intensa/)
  assert.equal(matchRationalePreference(nutrition, 'cleansing-intense'), undefined)
  assert.match(matchRationalePreference(gentle, 'cleansing-gentle') ?? '', /limpeza suave/)
  assert.equal(matchRationalePreference(gentle, 'fragrance-gentle'), undefined)
  assert.match(matchRationalePreference(floral, 'fragrance-gentle') ?? '', /fragrância suave/)
  const hydration = product(25)
  assert.match(matchRationalePreference(hydration, 'hydration') ?? '', /hidratação/)
  const body = hidrasplashResponseProfile.presentation.recommendationReasons(floral, {
    searchInput: { category: 'sabonetes', subcategory: 'barra', skinTypes: ['seca'], requireInStock: true, limit: 1 }, sensoryTerms: [],
  })
  assert.match(body.primary.join(' '), /posicionamento comercial para pele seca/)
  assert.match(body.secondary.join(' '), /sabonete em barra/)
})

test('applies the three and four reason limits after prioritizing and deduplicating', () => {
  const composer = createChatResponseComposer(hidrasplashResponseProfile, [])
  const context = presentation('Mudei: meu limite agora é R$ 47 e prefiro limpeza intensa.')
  const normal = composer.recommendation(product(9), context, '')
  const explained = composer.recommendation(product(9), context, '', undefined, true)
  for (const pattern of [/oleosidade/, /preferência por limpeza intensa/, /R\$ 46,90.*R\$ 47,00/]) {
    assert.match(normal, pattern)
    assert.match(explained, pattern)
  }
  assert.doesNotMatch(normal, /objetivo anticaspa|preferência por frescor/)
  assert.match(explained, /objetivo anticaspa/)
  assert.doesNotMatch(explained, /preferência por frescor/)

  const duplicate = createChatResponseComposer({
    ...hidrasplashResponseProfile,
    presentation: { recommendationReasons: () => ({ primary: ['motivo repetido'], secondary: ['motivo repetido', 'outro motivo'] }) },
  }, [])
  const result = duplicate.recommendation(product(9), context, '')
  assert.equal((result.match(/motivo repetido/g) ?? []).length, 1)
  assert.match(result, /outro motivo/)
})
