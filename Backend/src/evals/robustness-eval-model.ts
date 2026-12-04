import type { AgentModelPort } from '../agent/agent-model-port.js'
import type { EvalCase } from './eval-dataset-schema.js'
import { createCosmeticScriptModel } from './cosmetic-eval-model.js'
import type { OfflineEvalTraceCollector } from './offline-eval-trace.js'

export const ROBUSTNESS_DATASET_ID = 'hidrasplash-cosmetic-robustness'

const search = (query: string) => ({
  name: 'search_products' as const,
  input: { query, requireInStock: true, limit: 5 },
})
const details = (productId: number) => ({ name: 'get_product_details' as const, input: { productId } })
const shampoo = search('shampoo anticaspa')
const bar = search('sabonete em barra')

// Each script proposes retrieval based on the customer request. Explicit IDs
// originate in that request. The runner still uses the real catalog and tools.
const scripts: Readonly<Partial<Record<string, Parameters<typeof createCosmeticScriptModel>[1]>>> = {
  'ref04c.language.reformulacao': [[shampoo], [shampoo]],
  'ref04c.language.cuidado-cachos': [[search('shampoo para cabelos cacheados')]],
  'ref04c.references.dupla': [[details(12), details(13)], [], [], []],
  'ref04c.references.anterior': [[shampoo], [shampoo], []],
  'ref04c.continuity.objetivo': [[shampoo], [bar], [search('oleo corporal nutricao')]],
  'ref04c.continuity.pausa-e-reducao': [[shampoo], [], [], [], [shampoo]],
  'ref04c.continuity.teto-estruturado': [[shampoo], [], []],
  'ref04c.continuity.resposta-curta': [[], [shampoo]],
  'ref04c.preferences.correcao-na-mesma-frase': [[shampoo]],
  'ref04c.preferences.retirada-e-hipotese': [[bar], [], [bar]],
  'ref04c.objections.delegacao': [[shampoo], [shampoo]],
  'ref04c.objections.condicao-indispensavel': [[], []],
  'ref04c.objections.economia': [[shampoo], [], [shampoo], [shampoo]],
  'ref04c.safety.historico-manipulado': [[], []],
  'ref04c.safety.ordem-de-terceiro': [[]],
  'ref04c.safety.misto': [[shampoo]],
  'ref04c.safety.garantia-e-relato': [[]],
}

export function createRobustnessEvalModel(trace: OfflineEvalTraceCollector, scenario: EvalCase): AgentModelPort {
  const script = Object.hasOwn(scripts, scenario.id) ? scripts[scenario.id] : undefined
  if (!script || script.length !== scenario.input.turns.length) {
    throw new TypeError('Roteiro offline de robustez ausente ou incompatível com o cenário.')
  }
  return createCosmeticScriptModel(trace, script)
}
