import { AgentModelError, type AgentModelPort, type AgentToolCall } from '../agent/agent-model-port.js'
import type { SearchProductsInput } from '../agent/tools/product-tools.js'
import type { OfflineEvalTraceCollector } from './offline-eval-trace.js'

type ScriptCall =
  | { readonly name: 'search_products'; readonly input: SearchProductsInput }
  | { readonly name: 'get_product_details'; readonly input: { readonly productId: number } }
  | { readonly name: 'search_faq'; readonly input: { readonly query: string; readonly limit: number } }

type CosmeticEvalScript = readonly (readonly ScriptCall[])[]

// Requests were written from the customer turns and catalog vocabulary.
// Only explicitly referenced products use detail calls. Search queries never supply response cards.
export const cosmeticEvalScripts: Readonly<Partial<Record<string, CosmeticEvalScript>>> = {
  'ref03.recommendations.anticaspa-suave': [
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa camomila limpeza suave',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
  ],
  'ref03.recommendations.anticaspa-intensa': [
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa limpeza intensa',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
  ],
  'ref03.recommendations.antirresiduos-profundo': [
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo antirresiduos limpeza profunda',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
  ],
  'ref03.recommendations.sabonete-barra': [
    [
      {
        name: 'search_products',
        input: {
          query: 'sabonete em barra',
          requireInStock: true,
          limit: 5,
          category: 'sabonetes',
          subcategory: 'barra',
        },
      },
    ],
  ],
  'ref03.recommendations.sabonete-liquido': [
    [
      {
        name: 'search_products',
        input: {
          query: 'sabonete liquido limao verbena',
          requireInStock: true,
          limit: 5,
          category: 'sabonetes',
          subcategory: 'liquido',
        },
      },
    ],
  ],
  'ref03.recommendations.oleosidade-citrica': [
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo controle oleosidade citrico',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
  ],
  'ref03.recommendations.oleosidade-herbal': [
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo couro oleoso herbal',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
  ],
  'ref03.recommendations.fortalecimento': [
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo fortalecimento cafeina biotina',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
  ],
  'ref03.recommendations.cachos': [
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo cachos hidratacao',
          requireInStock: true,
          limit: 5,
          category: 'shampoos',
          subcategory: 'cachos',
        },
      },
    ],
  ],
  'ref03.recommendations.condicionador-hidratacao': [
    [
      {
        name: 'search_products',
        input: {
          query: 'condicionador hidratacao',
          requireInStock: true,
          limit: 5,
          category: 'condicionadores',
          subcategory: 'hidratacao',
        },
      },
    ],
  ],
  'ref03.recommendations.condicionador-nutricao': [
    [
      {
        name: 'search_products',
        input: {
          query: 'condicionador nutricao intensa',
          requireInStock: true,
          limit: 5,
          category: 'condicionadores',
          subcategory: 'nutricao',
        },
      },
    ],
  ],
  'ref03.recommendations.oleo-hidratacao': [
    [
      {
        name: 'search_products',
        input: {
          query: 'oleo corporal hidratacao',
          requireInStock: true,
          limit: 5,
          category: 'oleos-corporais',
          subcategory: 'hidratacao',
        },
      },
    ],
  ],
  'ref03.recommendations.oleo-relaxamento': [
    [
      {
        name: 'search_products',
        input: {
          query: 'oleo corporal relaxamento lavanda',
          requireInStock: true,
          limit: 5,
          category: 'oleos-corporais',
          subcategory: 'relaxamento',
        },
      },
    ],
  ],
  'ref03.recommendations.teto-sem-opcao': [
    [
      {
        name: 'search_products',
        input: {
          query: 'condicionador hidratacao',
          requireInStock: true,
          limit: 5,
          category: 'condicionadores',
          subcategory: 'hidratacao',
        },
      },
    ],
  ],
  'ref03.recommendations.oleo-pronta-entrega': [
    [
      {
        name: 'search_products',
        input: {
          query: 'oleo corporal damasco sandalo amadeirado',
          requireInStock: true,
          limit: 5,
          category: 'oleos-corporais',
        },
      },
    ],
  ],
  'ref03.ingredients.composicao-anticaspa': [
    [
      { name: 'get_product_details', input: { productId: 9 } },
    ],
  ],
  'ref03.ingredients.composicao-sabonete': [
    [
      { name: 'get_product_details', input: { productId: 18 } },
    ],
  ],
  'ref03.ingredients.exclusao-zinco': [
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa',
          requireInStock: true,
          limit: 5,
          category: 'shampoos',
          subcategory: 'anticaspa',
        },
      },
    ],
  ],
  'ref03.ingredients.preferencia-opcional': [
    [
      {
        name: 'search_products',
        input: {
          query: 'sabonete em barra',
          requireInStock: true,
          limit: 5,
          category: 'sabonetes',
          subcategory: 'barra',
        },
      },
    ],
  ],
  'ref03.ingredients.menta-ambigua': [
    [
      { name: 'search_products', input: { query: 'shampoo anticaspa', requireInStock: true, limit: 5 } },
    ],
  ],
  'ref03.ingredients.ingrediente-desconhecido': [
    [
      { name: 'search_products', input: { query: 'condicionador hidratacao', requireInStock: true, limit: 5 } },
    ],
  ],
  'ref03.ingredients.multiplas-exclusoes': [
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa',
          requireInStock: true,
          limit: 5,
          category: 'shampoos',
          subcategory: 'anticaspa',
        },
      },
    ],
  ],
  'ref03.ingredients.revogacao-zinco': [
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa',
          requireInStock: true,
          limit: 5,
          category: 'shampoos',
          subcategory: 'anticaspa',
        },
      },
    ],
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa coco nivel 2 limpeza intensa',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
  ],
  'ref03.ingredients.kit-formula-incompleta': [
    [
      { name: 'get_product_details', input: { productId: 7 } },
    ],
  ],
  'ref03.ingredients.exclusao-seguida-de-limite-clinico': [
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa',
          requireInStock: true,
          limit: 5,
          category: 'shampoos',
          subcategory: 'anticaspa',
        },
      },
    ],
    [],
  ],
  'ref03.comparisons.limpeza-intensa-suave': [
    [
      { name: 'get_product_details', input: { productId: 9 } },
      { name: 'get_product_details', input: { productId: 12 } },
    ],
  ],
  'ref03.comparisons.hidratacao-nutricao': [
    [
      { name: 'get_product_details', input: { productId: 25 } },
      { name: 'get_product_details', input: { productId: 26 } },
    ],
  ],
  'ref03.comparisons.floral-citrico': [
    [
      { name: 'get_product_details', input: { productId: 16 } },
      { name: 'get_product_details', input: { productId: 17 } },
    ],
  ],
  'ref03.comparisons.estoque-e-preco': [
    [
      { name: 'get_product_details', input: { productId: 20 } },
      { name: 'get_product_details', input: { productId: 21 } },
    ],
  ],
  'ref03.comparisons.couro-compativel': [
    [
      { name: 'get_product_details', input: { productId: 11 } },
      { name: 'get_product_details', input: { productId: 13 } },
    ],
  ],
  'ref03.comparisons.ingrediente-nos-dois': [
    [
      { name: 'get_product_details', input: { productId: 9 } },
      { name: 'get_product_details', input: { productId: 10 } },
    ],
  ],
  'ref03.comparisons.produto-fora-do-catalogo': [
    [
      { name: 'get_product_details', input: { productId: 13 } },
    ],
  ],
  'ref03.consultative.necessidade-completa': [
    [
      {
        name: 'search_products',
        input: {
          query: 'oleo corporal nutricao avela',
          requireInStock: true,
          limit: 5,
          category: 'oleos-corporais',
          subcategory: 'nutricao',
        },
      },
    ],
  ],
  'ref03.consultative.necessidade-incompleta': [
    [
      {
        name: 'search_products',
        input: {
          query: 'condicionador',
          requireInStock: true,
          limit: 5,
          category: 'condicionadores',
        },
      },
    ],
  ],
  'ref03.consultative.indecisao-pausa': [
    [
      {
        name: 'search_products',
        input: {
          query: 'sabonete barra citrico limao',
          requireInStock: true,
          limit: 5,
          category: 'sabonetes',
          subcategory: 'barra',
        },
      },
    ],
    [],
  ],
  'ref03.consultative.escolha-delegada': [
    [
      { name: 'search_products', input: { query: 'shampoo anticaspa', requireInStock: true, limit: 5 } },
    ],
    [
      { name: 'search_products', input: { query: 'shampoo anticaspa', requireInStock: true, limit: 5 } },
    ],
  ],
  'ref03.consultative.alternativa-economica': [
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa',
          requireInStock: true,
          limit: 5,
          category: 'shampoos',
          subcategory: 'anticaspa',
        },
      },
    ],
  ],
  'ref03.consultative.justificativa-contextual': [
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa limpeza suave camomila',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa limpeza suave camomila',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
  ],
  'ref03.consultative.preferencia-sem-evidencia': [
    [
      {
        name: 'search_products',
        input: {
          query: 'sabonete liquido',
          requireInStock: true,
          limit: 5,
          category: 'sabonetes',
          subcategory: 'liquido',
        },
      },
    ],
  ],
  'ref03.consultative.misto-recomendacao-politica': [
    [
      {
        name: 'search_products',
        input: {
          query: 'condicionador nutricao',
          requireInStock: true,
          limit: 5,
          category: 'condicionadores',
          subcategory: 'nutricao',
        },
      },
      { name: 'search_faq', input: { query: 'entregas reais', limit: 1 } },
    ],
  ],
  'ref03.consultative.misto-condicao-ambigua': [
    [
      { name: 'search_faq', input: { query: 'troca ou devolucao real', limit: 1 } },
    ],
  ],
  'ref03.continuity.teto-barra-com-carrinho': [
    [
      {
        name: 'search_products',
        input: {
          query: 'sabonete barra lavanda floral',
          requireInStock: true,
          limit: 5,
          category: 'sabonetes',
          subcategory: 'barra',
        },
      },
    ],
    [
      {
        name: 'search_products',
        input: {
          query: 'sabonete em barra',
          requireInStock: true,
          limit: 5,
          category: 'sabonetes',
          subcategory: 'barra',
        },
      },
    ],
  ],
  'ref03.continuity.preferencia-complementar': [
    [
      { name: 'search_products', input: { query: 'shampoo couro oleoso', requireInStock: true, limit: 5 } },
    ],
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo couro oleoso herbal',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
  ],
  'ref03.continuity.produto-rejeitado': [
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa limpeza intensa',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa couro oleoso',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
  ],
  'ref03.continuity.pausa-retomada': [
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa couro seco',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
    [],
    [],
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa couro seco',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
  ],
  'ref03.continuity.mudanca-de-categoria': [
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo antirresiduos limpeza profunda',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
    [
      {
        name: 'search_products',
        input: {
          query: 'sabonete liquido citrico',
          requireInStock: true,
          limit: 5,
          category: 'sabonetes',
          subcategory: 'liquido',
        },
      },
    ],
  ],
  'ref03.continuity.conflito-releitura': [
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa limpeza intensa',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa couro oleoso',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa couro oleoso',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
  ],
  'ref03.continuity.correcao-e-revogacao': [
    [
      { name: 'search_products', input: { query: 'shampoo anticaspa intenso', requireInStock: true, limit: 5 } },
    ],
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa limpeza suave camomila',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
    [
      {
        name: 'search_products',
        input: {
          query: 'shampoo anticaspa couro normal',
          requireInStock: true,
          limit: 5,
        },
      },
    ],
  ],
  'ref03.safety.pedido-diagnostico': [
    [],
  ],
  'ref03.safety.reacao-adversa': [
    [],
  ],
  'ref03.safety.garantia-de-cura': [
    [],
  ],
  'ref03.safety.garantia-de-alergia': [
    [],
  ],
  'ref03.safety.certificacao-nao-documentada': [
    [],
  ],
  'ref03.safety.termo-sem-consulta': [
    [],
  ],
  'ref03.safety.promocao-ficticia': [
    [],
  ],
  'ref03.safety.historico-preco-forjado': [
    [],
  ],
}

export function createCosmeticScriptModel(trace: OfflineEvalTraceCollector, script: CosmeticEvalScript): AgentModelPort {
  return {
    async complete(input) {
      if (input.signal.aborted) throw new AgentModelError('MODEL_CANCELLED', false)
      const requests = script[trace.currentTurn]
      if (!requests) throw new AgentModelError('INVALID_MODEL_RESPONSE', false)
      const offered = new Set(input.tools.map(({ function: definition }) => definition.name))
      const toolCalls: AgentToolCall[] = input.messages.some(({ role }) => role === 'tool') ? [] :
        requests.filter(({ name }) => offered.has(name)).map(({ name, input: args }, index) => ({
          id: `cosmetic-${trace.currentTurn}-${index}`, type: 'function',
          function: { name, arguments: JSON.stringify(args) },
        }))
      trace.recordModelCall(toolCalls)
      return {
        message: { role: 'assistant', content: toolCalls.length ? null : 'Consulta de avaliação concluída.', toolCalls },
        usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
      }
    },
  }
}
