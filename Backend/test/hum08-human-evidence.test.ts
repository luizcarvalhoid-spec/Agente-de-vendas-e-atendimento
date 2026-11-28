import assert from 'node:assert/strict'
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
      if (integrated) {
        const run = await runOfflineEval(pkg.sample.datasetId, { scenarioId: pkg.sample.scenarioId })
        assert.equal(run.technicalStatus, 'completed')
        assert.deepEqual(run.scenarios[0]?.turns.map((turn) => ({
          index: turn.turn, user: turn.message, assistant: turn.response?.message,
        })), pkg.turns)
      }
    }
  }
  assert.throws(() => resolveOfflineEvalDataset('hum08-internal-review'), /desconhecido/)
})
