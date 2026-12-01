import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

import { loadEvalDataset } from '../src/evals/eval-loader.js'
import { loadHumanEvalRubric } from '../src/evals/human-eval-rubric.js'
import { loadHumanReviewPackage } from '../src/evals/human-review-evaluation.js'
import { buildHumanReviewPackage, buildHumanReviewTemplate, loadHumanConversationSample } from '../src/evals/human-review-package.js'
import { humanReviewTemplateSchema } from '../src/evals/human-review-schema.js'
import { resolveOfflineEvalDataset, runOfflineEval } from '../src/evals/offline-eval-runner.js'

const fixture = (name: string) => fileURLToPath(new URL('../evals/fixtures/human-review/hum08/' + name + '.v1.json', import.meta.url))

test('HUM-08 samples remain sanitized, attributable and unevaluated under the universal rubric', async () => {
  const rubric = await loadHumanEvalRubric()
  const preparedDirectory = process.env.HUM08_REVIEW_DIR
  for (const name of ['hidrasplash', 'papelaria', 'eletronicos', 'vestuario']) {
    const sample = await loadHumanConversationSample(fixture(name))
    const integrated = name === 'hidrasplash'
    if (integrated) {
      // The HUM-08 conversation was captured before REF-02 changed the wording.
      const original = (await readFile(fixture(name), 'utf8')).replace(/\r\n/g, '\n')
      assert.equal(createHash('sha256').update(original).digest('hex'),
        'cefe6b8b7828c52713e02e7925eabd3e865909bbcf9ef03dfa7cecc9b2f4cbed')
    }
    const dataset = await loadEvalDataset(integrated
      ? resolveOfflineEvalDataset(sample.sample.datasetId) : fixture('internal-review'))
    assert.equal(sample.sample.origin.kind, integrated ? 'deterministic_offline' : 'manually_simulated', name)
    assert.equal(sample.sample.origin.performanceEvidence, 'not_real_performance', name)
    const pkg = buildHumanReviewPackage(dataset, rubric, sample)
    assert.equal(pkg.packageStatus, 'prepared_not_evaluated', name)
    assert.equal(pkg.turns.length, 2, name)
    assert.ok(pkg.reviewItems.length > 0, name)
    if (!integrated) assert.equal(pkg.rubricDimensions.length, 6, name)
    assert.ok(pkg.reviewItems.every((item) => item.status === 'not_evaluated'), name)
    const template = buildHumanReviewTemplate(pkg)
    assert.equal(template.templateStatus, 'template_not_submitted', name)
    assert.equal(template.submission.reviewerId, null, name)
    assert.ok(template.judgements.every((item) => item.score === null && item.status === null && item.evidenceReferences.length === 0), name)

    if (preparedDirectory) {
      const stem = join(preparedDirectory, pkg.sample.id)
      assert.deepEqual(await loadHumanReviewPackage(stem + '.review-package.v1.json'), pkg)
      const templateFile = await readFile(stem + '.review-template.v1.json', 'utf8')
      assert.deepEqual(humanReviewTemplateSchema.parse(JSON.parse(templateFile)), template)
    }
  }
  assert.throws(() => resolveOfflineEvalDataset('hum08-internal-review'), /desconhecido/)
})

test('REF-02 recaptures the current HidraSplash evidence and keeps human evaluation pending', async () => {
  const samplePath = fileURLToPath(new URL('../evals/fixtures/human-review/ref02/hidrasplash.v1.json', import.meta.url))
  const sample = await loadHumanConversationSample(samplePath)
  assert.deepEqual(sample.sample.origin, {
    kind: 'deterministic_offline', attestation: 'offline_runner_output', performanceEvidence: 'not_real_performance',
  })
  const dataset = await loadEvalDataset(resolveOfflineEvalDataset(sample.sample.datasetId))
  const pkg = buildHumanReviewPackage(dataset, await loadHumanEvalRubric(), sample)
  assert.equal(pkg.packageStatus, 'prepared_not_evaluated')
  assert(pkg.reviewItems.every(({ status }) => status === 'not_evaluated'))

  const run = await runOfflineEval(sample.sample.datasetId, { scenarioId: sample.sample.scenarioId, evaluateAssertions: true })
  assert.equal(run.technicalStatus, 'completed')
  const turns = run.scenarios[0]?.turns ?? []
  assert.deepEqual(turns.map(({ turn, message, response }) => ({
    index: turn, user: message, assistant: response?.message,
  })), pkg.turns)
  assert.deepEqual(turns.map(({ trace }) => trace.modelCalls), [2, 2])
  assert.deepEqual(turns.map(({ response }) => [response?.productIds, response?.products[0]?.price, response?.products[0]?.stock, response?.sourceIds]), [
    [[13], 48.9, 14, []], [[9], 46.9, 12, []],
  ])
  assert.deepEqual(run.evaluation?.assertionSummary, { passed: 8, failed: 0, notEvaluated: 0 })
})
