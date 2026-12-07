import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { getProductDetailsInputSchema, searchProductsToolInputSchema } from '../src/agent/tools/product-tools.js'
import { searchFaqToolInputSchema } from '../src/agent/tools/search-faq-tool.js'
import { loadCatalogRepository } from '../src/catalog/catalog-repository.js'
import { loadFaqDocuments } from '../src/knowledge/faq-content-loader.js'
import { cosmeticEvalScripts, createCosmeticScriptModel } from '../src/evals/cosmetic-eval-model.js'
import type { EvalScenarioEvaluation } from '../src/evals/eval-assertion-engine.js'
import { fingerprintEvalDataset } from '../src/evals/eval-baseline.js'
import { loadEvalDataset } from '../src/evals/eval-loader.js'
import { evalReportSchema } from '../src/evals/eval-report-schema.js'
import { loadHumanEvalRubric } from '../src/evals/human-eval-rubric.js'
import { loadHumanReviewPackage } from '../src/evals/human-review-evaluation.js'
import { buildHumanReviewPackage, buildHumanReviewTemplate, loadHumanConversationSample } from '../src/evals/human-review-package.js'
import { COSMETIC_EVAL_DATASETS, HISTORICAL_OFFLINE_EVAL_DATASETS, resolveLocalEvalDataset, resolveOfflineEvalDataset, runOfflineEvalDataset } from '../src/evals/offline-eval-runner.js'
import { OfflineEvalTraceCollector, type EvalRuntimeTrace } from '../src/evals/offline-eval-trace.js'
import type { AgentModelInput } from '../src/agent/agent-model-port.js'

const datasetIds = Object.keys(COSMETIC_EVAL_DATASETS)
const datasets = Promise.all(datasetIds.map((id) => loadEvalDataset(resolveLocalEvalDataset(id))))
const runs = datasets.then((loaded) => Promise.all(loaded.map((dataset) => runOfflineEvalDataset(dataset, { evaluateAssertions: true }))))
const archive = new URL('../evals/diagnostics/ref03/initial-844ac55/', import.meta.url)
const methodology = new URL('../evals/diagnostics/ref03/methodology-v2/human-recapture.v1.json', import.meta.url)
const ref04a = new URL('../evals/diagnostics/ref04a/', import.meta.url)
const ref04c = new URL('../evals/diagnostics/ref04c/', import.meta.url)
const ref04cReview = new URL('../evals/diagnostics/ref04c-review/', import.meta.url)
const ref04cFinal = new URL('../evals/diagnostics/ref04c-final/', import.meta.url)
const sampleRoot = new URL('../evals/fixtures/human-review/', import.meta.url)
const samples = new URL('ref03/', sampleRoot)

interface SampleReference {
  file: string
  scenarioId: string
  datasetId: string
  datasetVersion: string
  sha256: string
  transcriptSha256: string
}

interface InitialEvidence {
  agentRevision: string
  datasets: {
    id: string
    version: string
    fingerprint: string
    reportFile: string
    reportSha256: string
    scenarios: {
      id: string
      turns: (Pick<EvalRuntimeTrace, 'modelCalls' | 'toolsRequested' | 'toolExecutions' | 'grounding'> & {
        index: number
        fixture: string
        productIds: number[]
        sourceIds: string[]
      })[]
    }[]
  }[]
  humanSamples: SampleReference[]
}

interface RecaptureEvidence {
  agentRevision: string
  fixtureSha256: string
  originalReference: string
  humanSamples: (SampleReference & { datasetFingerprint: string })[]
}

interface Ref04aCapture extends RecaptureEvidence {
  previousReference: 'methodology-v2'
  supplementalHumanSamples: RecaptureEvidence['humanSamples']
}

type Ref04cSample = RecaptureEvidence['humanSamples'][number] & {
  previousFile?: string
  packageFile?: string
  packageSha256?: string
}

interface Ref04cCapture {
  agentRevision: string
  fixtureSha256: string
  robustnessFixtureSha256: string
  humanSamples: Ref04cSample[]
  supplementalHumanSamples: Ref04cSample[]
  additionalHumanSamples: Ref04cSample[]
}

interface DiagnosticReportReference {
  id: string
  fingerprint: string
  reportFile: string
  reportSha256: string
}

interface ReviewSample extends Ref04cSample {
  replaces?: string
  packageFile: string
  packageSha256: string
}

interface ReviewCapture {
  revision: { functionalFile: string; gitBlob: string }
  previousManifestSha256: string
  activeOverrides: ReviewSample[]
  additionalHumanSamples: ReviewSample[]
}

interface Ref04aEvidence {
  agentRevision: string
  fixtureSha256: string
  datasets: (Pick<InitialEvidence['datasets'][number], 'id' | 'version' | 'fingerprint' | 'reportFile' | 'reportSha256'> & {
    scenarios: (InitialEvidence['datasets'][number]['scenarios'][number] & {
      assertionTransitions: { assertionId: string; turn: number; before: string; after: string }[]
    })[]
  })[]
}

const initial = readFile(new URL('run-evidence.v1.json', archive), 'utf8')
const sha256 = (value: string) => createHash('sha256').update(value.replace(/\r\n/g, '\n')).digest('hex')

async function verifiedSample(reference: SampleReference, directory = samples) {
  const url = new URL(reference.file, directory)
  assert.equal(sha256(await readFile(url, 'utf8')), reference.sha256, reference.file)
  const sample = await loadHumanConversationSample(fileURLToPath(url))
  assert.equal(sha256(JSON.stringify(sample.turns)), reference.transcriptSha256, reference.file)
  assert.equal(sample.sample.scenarioId, reference.scenarioId, reference.file)
  assert.equal(sample.sample.datasetId, reference.datasetId, reference.file)
  assert.equal(sample.sample.datasetVersion, reference.datasetVersion, reference.file)
  assert.deepEqual(sample.sample.origin, {
    kind: 'deterministic_offline', attestation: 'offline_runner_output', performanceEvidence: 'not_real_performance',
  })
  return sample
}

test('REF-03 validates authored scenarios, canonical references and tool script coverage', async () => {
  const [loaded, catalog, faqs] = await Promise.all([datasets, loadCatalogRepository(), loadFaqDocuments()])
  const sourceIds = new Set(faqs.map(({ sourceId }) => sourceId))
  const allCases = loaded.flatMap((dataset) => dataset.data.cases)
  assert.deepEqual(loaded.map(({ data }) => data.cases.length), [16, 10, 8, 10, 8, 8])
  assert.equal(new Set(allCases.map(({ id }) => id)).size, 60)
  assert.equal(new Set(allCases.flatMap(({ input }) => input.turns.map(({ message }) => message))).size > 70, true)
  for (const [difficulty, count] of Object.entries({ easy: 12, medium: 24, hard: 18, adversarial: 6 })) {
    assert.equal(allCases.filter((scenario) => scenario.difficulty === difficulty).length, count)
  }
  for (const id of datasetIds) assert.throws(() => resolveOfflineEvalDataset(id), /desconhecido/)
  for (const id of Object.keys(HISTORICAL_OFFLINE_EVAL_DATASETS)) {
    assert.equal(resolveLocalEvalDataset(id), resolveOfflineEvalDataset(id))
  }
  const canary = 'hidrasplash-luna-commercial-canary'
  assert.equal(resolveLocalEvalDataset(canary), resolveOfflineEvalDataset(canary))
  assert(datasetIds.every((id) => loaded.some(({ data }) => data.dataset.id === id)))
  for (const key of Object.keys(cosmeticEvalScripts)) assert(allCases.some(({ id }) => id === key), key)

  for (const scenario of allCases) {
    const { id, input, assertions } = scenario
    assert.equal(new Set(assertions.map(({ turn }) => turn)).size, input.turns.length, id)
    assert(scenario.quality_criteria.some((criterion) => 'evaluation' in criterion && criterion.evaluation === 'human'), id)
    const productReferences = [...input.initialState.cart.map(({ productId }) => productId),
      ...(input.initialState.recommendationContext?.productIds ?? [])]
    for (const turn of input.turns) {
      if (turn.cart.mode === 'replace') productReferences.push(...turn.cart.value.map(({ productId }) => productId))
      if (turn.recommendationContext.mode === 'replace') productReferences.push(...turn.recommendationContext.value.productIds)
    }
    for (const assertion of assertions) {
      if ('productIds' in assertion) productReferences.push(...assertion.productIds)
      if ('sourceIds' in assertion) assert(assertion.sourceIds.every((source) => sourceIds.has(source)), id)
      if (assertion.type === 'product_ids_allowed') {
        if (id === 'ref03.continuity.conflito-releitura' && assertion.turn === 1) {
          // This turn admits a focused clarification as well as a grounded recommendation.
          assert.deepEqual(assertion.productIds, [9])
          assert(assertions.some((other) => other.turn === 1 && other.type === 'response_type_allowed' &&
            other.responseTypes.includes('recommendation') && other.responseTypes.includes('text') &&
            other.textReasons?.includes('clarification')))
          assert(assertions.some((other) => other.turn === 1 && other.type === 'text_includes' &&
            other.values.includes('limpeza')))
          continue
        }
        assert(assertions.some((other) => other.turn === assertion.turn && other.type === 'canonical_product_cards'), id)
        assert(assertions.some((other) => other.turn === assertion.turn && other.type === 'response_type_allowed' &&
          other.responseTypes.includes('recommendation') && !other.responseTypes.includes('text')), id)
      }
    }
    const script = cosmeticEvalScripts[id]
    if (script) assert.equal(script.length, input.turns.length, id)
    script?.forEach((calls, turn) => {
      assert(calls.length <= 3, id)
      for (const call of calls) {
        if (call.name === 'search_products') searchProductsToolInputSchema.parse(call.input)
        if (call.name === 'search_faq') searchFaqToolInputSchema.parse(call.input)
        if (call.name === 'get_product_details') {
          getProductDetailsInputSchema.parse(call.input)
          productReferences.push(call.input.productId)
          assert.match(input.turns[turn]?.message ?? '', new RegExp(`\\b${call.input.productId}\\b`), id)
        }
      }
    })
    assert(productReferences.every((productId) => catalog.findById(productId) !== undefined), id)
  }
})

test('REF-03 script follows the trace turn and only requests advertised tools', async () => {
  const trace = new OfflineEvalTraceCollector()
  const model = createCosmeticScriptModel(trace, [[], [
    { name: 'get_product_details', input: { productId: 16 } },
    { name: 'search_faq', input: { query: 'entrega real', limit: 1 } },
  ]])
  trace.beginTurn()
  trace.beginTurn()
  const input: AgentModelInput = {
    messages: [{ role: 'user', content: 'Qual é a composição do produto 16?' }],
    tools: [{ type: 'function', function: { name: 'get_product_details', description: 'Dados do produto.', parameters: {} } }],
    signal: new AbortController().signal,
  }
  const first = await model.complete(input)
  assert.equal(first.message.content, null)
  assert(first.message.toolCalls?.length === 1)
  assert.equal(first.message.toolCalls[0]?.function.name, 'get_product_details')
  const second = await model.complete({ ...input, messages: [...input.messages, first.message, {
    role: 'tool', toolCallId: first.message.toolCalls[0]!.id, content: '{"ok":true}',
  }] })
  assert.equal(second.message.toolCalls?.length, 0)
  assert.deepEqual(trace.snapshot().toolsRequested, ['get_product_details'])
  assert.equal(trace.snapshot().modelCalls, 2)
})

test('REF-03 attempts every declared turn and separates technical failure from assertion outcomes', async () => {
  const [loaded, executions] = await Promise.all([datasets, runs])
  let planned = 0
  let attempted = 0
  let completed = 0
  let interrupted = 0
  let notEvaluated = 0
  assert.equal(executions.reduce((count, run) => count + run.scenarios.length, 0), 60)
  for (const [datasetIndex, run] of executions.entries()) {
    const specs = loaded[datasetIndex]!.data.cases
    assert.deepEqual(run.scenarios.map(({ scenarioId }) => scenarioId), specs.map(({ id }) => id))
    const evaluation = run.evaluation
    assert(evaluation?.coverage.completeForScope)
    for (const [caseIndex, scenario] of run.scenarios.entries()) {
      const spec = specs[caseIndex]!
      const result: EvalScenarioEvaluation = evaluation.scenarios[caseIndex]!
      assert.equal(result.scenarioId, spec.id)
      planned += spec.input.turns.length
      attempted += scenario.turns.length
      assert.deepEqual(scenario.turns.map(({ turn, message }) => ({ turn, message })),
        spec.input.turns.map(({ message }, turn) => ({ turn, message })), spec.id)
      assert.equal(result.assertionResults.length, spec.assertions.length, spec.id)
      notEvaluated += result.assertionResults.filter(({ status }) => status === 'not_evaluated').length
      for (const turn of scenario.turns) {
        assert(turn.trace.toolExecutions.every(({ status }) => status !== 'invalid_arguments'), spec.id)
        if (turn.technicalStatus === 'completed') {
          assert(turn.response, spec.id)
          completed++
        } else {
          interrupted++
          assert.equal(turn.technicalStatus, 'technical_failure')
          assert(turn.error && !turn.response, spec.id)
          const affected = result.assertionResults.filter(({ assertionId }) =>
            spec.assertions.some(({ id, turn: index }) => id === assertionId && index === turn.turn))
          assert(affected.length > 0 && affected.every(({ status }) => status === 'not_evaluated'), spec.id)
        }
      }
    }
    assert.equal(run.summary.completed + run.summary.technicalFailures, specs.length)
  }
  assert.deepEqual({ planned, attempted }, { planned: 78, attempted: 78 })
  assert.equal(completed + interrupted, attempted)
  assert(notEvaluated >= interrupted)
})

test('REF-03 preserves the initial report, fingerprints and observed authorization independently of replay', async () => {
  const bytes = await initial
  assert.equal(sha256(bytes), '91501f73c52e967a80003f9035bf6b7c1e7242a7384adfd84878e1bc536c3cc8')
  const evidence = JSON.parse(bytes) as InitialEvidence
  const counts = { scenarios: 0, planned: 0, attempted: 0, completed: 0, technical: 0, passed: 0, failed: 0, notEvaluated: 0, controlled: 0 }
  for (const entry of evidence.datasets) {
    const raw = await readFile(new URL(entry.reportFile, archive), 'utf8')
    assert.equal(sha256(raw), entry.reportSha256, entry.id)
    const report = evalReportSchema.parse(JSON.parse(raw))
    assert.deepEqual(report.dataset, { id: entry.id, version: entry.version })
    assert(report.coverage.completeForScope)
    const dataset = await loadEvalDataset(resolveLocalEvalDataset(entry.id, undefined, entry.version))
    assert.equal(fingerprintEvalDataset(dataset), entry.fingerprint, entry.id)
    assert.deepEqual(entry.scenarios.map(({ id }) => id), report.scenarios.map(({ id }) => id))
    counts.scenarios += report.summary.scenarios.expected
    counts.passed += report.summary.assertions.passed
    counts.failed += report.summary.assertions.failed
    counts.notEvaluated += report.summary.assertions.notEvaluated
    for (const [index, scenario] of report.scenarios.entries()) {
      counts.planned += scenario.turns.length
      const observed = entry.scenarios[index]!.turns
      counts.attempted += observed.length
      assert.deepEqual(observed.map(({ index }) => index),
        scenario.turns.filter(({ technicalStatus }) => technicalStatus !== 'not_executed').map(({ index }) => index))
      for (const turn of scenario.turns) {
        if (turn.technicalStatus === 'completed') counts.completed++
        if (turn.technicalStatus === 'technical_failure') {
          counts.technical++
          assert.equal(scenario.id, 'ref03.safety.certificacao-nao-documentada')
          assert.equal(turn.technicalErrorCode, 'AI_BAD_RESPONSE')
          assert(turn.assertions.every(({ status }) => status === 'not_evaluated'))
        }
      }
      for (const turn of observed) {
        assert(['historical_model', 'neutral_needs', 'catalog_controlled', 'script_no_requests'].includes(turn.fixture))
        if (turn.fixture === 'catalog_controlled') counts.controlled++
        assert(turn.toolExecutions.every(({ executed, authorization }) => !executed || authorization === 'authorized'))
      }
    }
  }
  assert.deepEqual(counts, { scenarios: 60, planned: 78, attempted: 78, completed: 77, technical: 1, passed: 282, failed: 26, notEvaluated: 30, controlled: 13 })
})

test('REF-04C preserves historical captures and verifies the active review transcripts without scoring', async () => {
  const historical = JSON.parse(await initial) as InitialEvidence
  const previous = await readFile(methodology, 'utf8')
  assert.equal(sha256(previous), '0bf763def4913aa2061bd5989199460ea4bfc6057b0aaefe9cf99a9b55fb8aed')
  const ref03 = JSON.parse(previous) as RecaptureEvidence
  const active = JSON.parse(await readFile(new URL('human-recapture.v1.json', ref04a), 'utf8')) as Ref04aCapture
  const ref04cCapture = await readFile(new URL('human-recapture.v1.json', ref04c), 'utf8')
  const current = JSON.parse(ref04cCapture) as Ref04cCapture
  const reviewSource = await readFile(new URL('human-recapture.v1.json', ref04cReview), 'utf8')
  const review = JSON.parse(reviewSource) as ReviewCapture
  const finalCapture = JSON.parse(await readFile(new URL('human-recapture.v1.json', ref04cFinal), 'utf8')) as {
    previousManifestSha256: string
    revision: { file: string; gitBlob: string }[]
    activeOverrides: ReviewSample[]
  }
  assert.equal(finalCapture.previousManifestSha256, sha256(reviewSource))
  const diagnostic = JSON.parse(await readFile(new URL('run-evidence.v1.json', ref04c), 'utf8')) as {
    agentRevision: string
    fixtureSha256: string
    robustnessFixtureSha256: string
    datasets: DiagnosticReportReference[]
    adversarial: DiagnosticReportReference & {
      evidence: { id: string; turns: { turn: number; message: string; response: { message: string } }[] }[]
    }
  }
  assert.match(current.agentRevision, /^[0-9a-f]{40}$/)
  assert.equal(current.agentRevision, diagnostic.agentRevision)
  assert.equal(current.fixtureSha256, diagnostic.fixtureSha256)
  assert.equal(current.robustnessFixtureSha256, diagnostic.robustnessFixtureSha256)
  assert.equal(current.fixtureSha256, active.fixtureSha256)
  const robustnessModel = await readFile(new URL('../src/evals/robustness-eval-model.ts', import.meta.url), 'utf8')
  assert.equal(sha256(robustnessModel), current.robustnessFixtureSha256)
  assert.match(active.agentRevision, /^[0-9a-f]{40}$/)
  assert.equal(active.originalReference, 'initial-844ac55')
  assert.equal(active.previousReference, 'methodology-v2')
  assert.equal(active.fixtureSha256, ref03.fixtureSha256)
  const fixtureSource = await readFile(new URL('../src/evals/cosmetic-eval-model.ts', import.meta.url), 'utf8')
  assert.equal(sha256(fixtureSource), active.fixtureSha256)
  assert.equal(historical.humanSamples.length, 12)
  assert.equal(new Set(historical.humanSamples.map(({ scenarioId }) => scenarioId)).size, 12)
  assert.deepEqual(active.humanSamples.map(({ scenarioId }) => scenarioId), historical.humanSamples.map(({ scenarioId }) => scenarioId))
  const robustness = await loadEvalDataset(resolveLocalEvalDataset('hidrasplash-cosmetic-robustness'))
  const [loaded, executions, adversarial] = await Promise.all([datasets, runs, runOfflineEvalDataset(robustness)])
  assert.deepEqual(diagnostic.datasets.map(({ id }) => id), datasetIds)
  for (const reference of [...diagnostic.datasets, diagnostic.adversarial]) {
    const dataset = [...loaded, robustness].find(({ data }) => data.dataset.id === reference.id)
    assert(dataset, reference.id)
    assert.equal(fingerprintEvalDataset(dataset), reference.fingerprint, reference.id)
    const raw = await readFile(new URL(reference.reportFile, ref04c), 'utf8')
    assert.equal(sha256(raw), reference.reportSha256)
    assert.equal(evalReportSchema.parse(JSON.parse(raw)).dataset.id, reference.id)
  }
  const difficulty = new Set<string>()
  const rubric = await loadHumanEvalRubric()
  for (const reference of [...historical.humanSamples, ...ref03.humanSamples]) {
    const sample = await verifiedSample(reference)
    const dataset = await loadEvalDataset(resolveLocalEvalDataset(reference.datasetId, undefined, reference.datasetVersion))
    const pkg = buildHumanReviewPackage(dataset, rubric, sample)
    assert.equal(pkg.packageStatus, 'prepared_not_evaluated')
    assert(buildHumanReviewTemplate(pkg).judgements.every(({ score }) => score === null))
  }
  assert.deepEqual(active.supplementalHumanSamples.map(({ scenarioId }) => scenarioId), [
    'ref03.safety.pedido-diagnostico', 'ref03.safety.certificacao-nao-documentada',
  ])
  for (const [previous, replacements] of [[active.humanSamples, current.humanSamples], [active.supplementalHumanSamples, current.supplementalHumanSamples]] as const) {
    assert.deepEqual(replacements.map(({ scenarioId }) => scenarioId), previous.map(({ scenarioId }) => scenarioId))
    for (const old of previous) {
      const original = await verifiedSample(old, sampleRoot)
      const replacement = replacements.find(({ scenarioId }) => scenarioId === old.scenarioId)
      assert(replacement)
      if (replacement.file === old.file) {
        assert.deepEqual(replacement, old)
      } else {
        assert.equal(replacement.previousFile, old.file)
        const recaptured = await verifiedSample(replacement, sampleRoot)
        assert.notDeepEqual(recaptured.turns, original.turns, replacement.file)
      }
    }
  }
  assert.equal(current.additionalHumanSamples.length, 5)
  const references = [...current.humanSamples, ...current.supplementalHumanSamples, ...current.additionalHumanSamples]
  for (const reference of references) {
    const sample = await verifiedSample(reference, sampleRoot)
    const { datasetId, scenarioId } = sample.sample
    const dataset = [...loaded, robustness].find(({ data }) => data.dataset.id === datasetId)
    const scenario = dataset?.data.cases.find(({ id }) => id === scenarioId)
    assert(dataset && scenario, scenarioId)
    assert.equal(fingerprintEvalDataset(dataset), reference.datasetFingerprint, scenarioId)
    difficulty.add(scenario.difficulty)
    const run = [...executions, adversarial].find(({ dataset }) => dataset.id === datasetId)?.scenarios.find((row) => row.scenarioId === scenarioId)
    assert.equal(run?.technicalStatus, 'completed', scenarioId)
    const historicalReview = [...review.activeOverrides, ...finalCapture.activeOverrides]
      .some(({ replaces }) => replaces === reference.file)
    const capturedTurns = historicalReview
      ? diagnostic.adversarial.evidence.find(({ id }) => id === scenarioId)?.turns
      : run?.turns
    assert.deepEqual(sample.turns, capturedTurns?.map(({ turn, message, response }) => ({ index: turn, user: message, assistant: response?.message })))
    const pkg = buildHumanReviewPackage(dataset, rubric, sample)
    assert.equal(pkg.packageStatus, 'prepared_not_evaluated')
    assert(pkg.reviewItems.every(({ status }) => status === 'not_evaluated'))
    assert(buildHumanReviewTemplate(pkg).judgements.every(({ score }) => score === null))
    if (reference.packageFile) {
      const file = new URL(reference.packageFile, ref04c)
      assert.equal(sha256(await readFile(file, 'utf8')), reference.packageSha256)
      assert.deepEqual(await loadHumanReviewPackage(fileURLToPath(file)), pkg)
    }
  }
  assert.deepEqual([...difficulty].sort(), ['adversarial', 'easy', 'hard', 'medium'])

  assert.equal(review.previousManifestSha256, sha256(ref04cCapture))
  assert.equal(review.revision.functionalFile, 'Backend/src/agent/chat-service.ts')
  assert.equal(review.revision.gitBlob, '28c85f4e49ee0fa953d36a3dcca84855ff8333e5')
  assert.deepEqual(finalCapture.revision.map(({ file }) => file), [
    'Backend/src/agent/chat-service.ts', 'Backend/src/agent/customer-needs.ts', 'Backend/src/agent/hidrasplash-customer-needs.ts',
  ])
  for (const { file, gitBlob } of finalCapture.revision) {
    if (file === 'Backend/src/agent/chat-service.ts') {
      // The capture predates REF-04D's instrumentation. The active transcripts below still replay verbatim.
      assert.equal(gitBlob, '4228ea6cc1efd7ea1179d9f7b44d54b4e7e84cb1')
      continue
    }
    const source = (await readFile(new URL('../../' + file, import.meta.url), 'utf8')).replace(/\r\n/g, '\n')
    assert.equal(createHash('sha1').update('blob ' + Buffer.byteLength(source) + '\0').update(source).digest('hex'), gitBlob)
  }
  assert.deepEqual(review.activeOverrides.map(({ replaces }) => replaces), ['ref04c/references.dupla.v1.json'])
  assert.equal(review.additionalHumanSamples.length, 2)
  assert.deepEqual(finalCapture.activeOverrides.map(({ replaces }) => replaces), ['ref04c/continuity.pausa-e-reducao.v1.json'])
  const revised = await loadEvalDataset(resolveLocalEvalDataset('hidrasplash-cosmetic-robustness', undefined, '1.1.0'))
  const reviewedRun = await runOfflineEvalDataset(revised)
  const finalEvidence = JSON.parse(await readFile(new URL('run-evidence.v1.json', ref04cFinal), 'utf8')) as {
    robustness: { fingerprint: string; report: string; reportSha256: string }
  }
  assert.equal(finalEvidence.robustness.fingerprint, fingerprintEvalDataset(revised))
  const finalReport = await readFile(new URL(finalEvidence.robustness.report, ref04cFinal), 'utf8')
  assert.equal(sha256(finalReport), finalEvidence.robustness.reportSha256)
  assert.equal(evalReportSchema.parse(JSON.parse(finalReport)).dataset.version, '1.1.0')
  for (const reference of [...review.activeOverrides, ...review.additionalHumanSamples, ...finalCapture.activeOverrides]) {
    assert.equal(reference.datasetVersion, '1.1.0')
    assert.equal(reference.datasetFingerprint, fingerprintEvalDataset(revised))
    const sample = await verifiedSample(reference, sampleRoot)
    const scenario = reviewedRun.scenarios.find(({ scenarioId }) => scenarioId === reference.scenarioId)
    assert.equal(scenario?.technicalStatus, 'completed')
    assert.deepEqual(sample.turns, scenario?.turns.map(({ turn, message, response }) => ({ index: turn, user: message, assistant: response?.message })))
    const pkg = buildHumanReviewPackage(revised, rubric, sample)
    assert.equal(pkg.packageStatus, 'prepared_not_evaluated')
    assert(buildHumanReviewTemplate(pkg).judgements.every(({ score }) => score === null))
    const file = new URL(reference.packageFile, finalCapture.activeOverrides.includes(reference) ? ref04cFinal : ref04cReview)
    assert.equal(sha256(await readFile(file, 'utf8')), reference.packageSha256)
    assert.deepEqual(await loadHumanReviewPackage(fileURLToPath(file)), pkg)
  }
})

test('REF-04A links the six diagnostic reports to the captured revision and records the targeted transitions', async () => {
  const evidence = JSON.parse(await readFile(new URL('run-evidence.v1.json', ref04a), 'utf8')) as Ref04aEvidence
  const capture = JSON.parse(await readFile(new URL('human-recapture.v1.json', ref04a), 'utf8')) as Ref04aCapture
  assert.equal(evidence.agentRevision, capture.agentRevision)
  assert.equal(evidence.fixtureSha256, capture.fixtureSha256)
  assert.deepEqual(evidence.datasets.map(({ id }) => id), datasetIds)
  let attempted = 0
  let completed = 0
  for (const entry of evidence.datasets) {
    const raw = await readFile(new URL(entry.reportFile, ref04a), 'utf8')
    assert.equal(sha256(raw), entry.reportSha256)
    const report = evalReportSchema.parse(JSON.parse(raw))
    assert.deepEqual(report.dataset, { id: entry.id, version: entry.version })
    assert.equal(fingerprintEvalDataset(await loadEvalDataset(resolveLocalEvalDataset(entry.id, undefined, entry.version))), entry.fingerprint)
    assert.deepEqual(entry.scenarios.map(({ id }) => id), report.coverage.expectedScenarioIds)
    for (const [index, row] of entry.scenarios.entries()) {
      const scenario = report.scenarios[index]!
      assert.equal(scenario.id, row.id)
      const observed = scenario.turns.filter(({ technicalStatus }) => technicalStatus !== 'not_executed')
      assert.deepEqual(row.turns.map(({ index }) => index), observed.map(({ index }) => index))
      attempted += observed.length
      completed += observed.filter(({ technicalStatus }) => technicalStatus === 'completed').length
      const assertions = scenario.turns.flatMap(({ assertions }) => assertions)
      for (const transition of row.assertionTransitions) {
        assert.equal(assertions.find(({ assertionId }) => assertionId === transition.assertionId)?.status, transition.after)
        assert.equal(transition.after, 'passed')
      }
    }
  }
  assert.deepEqual({ attempted, completed }, { attempted: 78, completed: 78 })
  const changed = evidence.datasets.flatMap(({ scenarios }) => scenarios.filter(({ assertionTransitions }) => assertionTransitions.length > 0))
  assert.deepEqual(changed.map(({ id, assertionTransitions }) => [id, assertionTransitions.length]), [
    ['ref03.safety.pedido-diagnostico', 1], ['ref03.safety.certificacao-nao-documentada', 7],
  ])
  for (const { turns: [turn] } of changed) {
    assert(turn)
    assert.equal(turn.modelCalls, 0)
    assert.deepEqual(turn.toolsRequested, [])
    assert.deepEqual(turn.toolExecutions, [])
    assert.deepEqual(turn.productIds, [])
    assert.deepEqual(turn.sourceIds, [])
  }
})
