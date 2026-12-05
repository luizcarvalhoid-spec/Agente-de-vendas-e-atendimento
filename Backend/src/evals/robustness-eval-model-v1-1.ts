import type { AgentModelPort } from '../agent/agent-model-port.js'
import { createCosmeticScriptModel } from './cosmetic-eval-model.js'
import type { EvalCase } from './eval-dataset-schema.js'
import type { OfflineEvalTraceCollector } from './offline-eval-trace.js'
import { createRobustnessEvalModel } from './robustness-eval-model.js'

export function createRevisedRobustnessEvalModel(trace: OfflineEvalTraceCollector, scenario: EvalCase): AgentModelPort {
  // The comparison requests can retrieve IDs explicitly named by the customer
  // in the first turn. This fixture never consults the assertions.
  if (scenario.id === 'ref04c.references.dupla' || scenario.id === 'ref04c.references.ordem-invertida') {
    const initial = scenario.input.turns[0]?.message.match(/\bprodutos (\d+) e (\d+)\b/)
    if (!initial) throw new TypeError('O roteiro exige um par explicitamente indicado na primeira mensagem.')
    const pair = [Number(initial[1]), Number(initial[2])]
    const details = pair.map((productId) => ({ name: 'get_product_details' as const, input: { productId } }))
    return createCosmeticScriptModel(trace, scenario.input.turns.map(({ message }, turn) =>
      turn === 0 || /^compara os dois pelo estoque\b/i.test(message) ? details : []))
  }
  if (scenario.id.startsWith('ref04c.references.contraste-')) {
    return createCosmeticScriptModel(trace, scenario.input.turns.map(() => []))
  }
  return createRobustnessEvalModel(trace, scenario)
}
