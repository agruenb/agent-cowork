/* eslint-disable */
/**
 * Random user sessions in real VS Code.
 *
 *   npm run test:e2e:fuzz                         fixed seeds (deterministic, fast)
 *   FUZZ_SEEDS=1,2,3 FUZZ_STEPS=60 ...            specific seeds / longer sessions
 *   FUZZ_MINUTES=30 ...                           fresh random seeds for N minutes (nightly)
 *   FUZZ_SAVE=1 ...                               save shrunk failures to test/e2e/regressions/
 */
import assert from 'assert';
import { vscodeSession, corpusDocuments } from './setup';
import { generatedDocuments } from './generatedCorpus';
import { generateActions, runSession, shrink, saveRegression, loadRegressions } from './fuzz';

const DEFAULT_SEEDS = [101, 202, 303, 404, 505, 606];
const STEPS = Number(process.env.FUZZ_STEPS || 25);
const MINUTES = Number(process.env.FUZZ_MINUTES || 0);

// Big documents slow every step down without finding more; keep the pool varied but quick.
const pool = [...corpusDocuments(), ...generatedDocuments()].filter((d) => d.content.length < 20000);

describe('Random user sessions (real VS Code)', function () {
  this.timeout(Math.max(300000, MINUTES * 60000 + 300000));

  describe('saved regressions', () => {
    for (const { file, r } of loadRegressions()) {
      it(`${file}: ${r.invariant}`, async () => {
        const failure = await runSession(vscodeSession(), r.doc, r.content, r.actions);
        assert.strictEqual(failure, null, failure ? `${failure.invariant} at step ${failure.step}: ${failure.message}` : '');
      });
    }
  });

  const seeds = process.env.FUZZ_SEEDS ? process.env.FUZZ_SEEDS.split(',').map(Number) : DEFAULT_SEEDS;
  const run = async (seed: number) => {
    const s = vscodeSession();
    const doc = pool[seed % pool.length];
    const actions = generateActions(seed, STEPS);
    const failure = await runSession(s, doc.name, doc.content, actions);
    if (!failure) return;
    const small = await shrink(s, doc.name, doc.content, actions, failure);
    const replay = JSON.stringify(small.actions);
    let saved = '';
    if (process.env.FUZZ_SAVE) {
      saved = saveRegression({ doc: doc.name, content: doc.content, seed, actions: small.actions, invariant: small.failure.invariant, message: small.failure.message });
    }
    assert.fail(
      `seed ${seed} on ${doc.name}: ${small.failure.invariant} at step ${small.failure.step}: ${small.failure.message}\n` +
        `      shrunk from ${actions.length} to ${small.actions.length} actions: ${replay}` +
        (saved ? `\n      saved: ${saved}` : '\n      (set FUZZ_SAVE=1 to store it as a regression)')
    );
  };

  if (MINUTES > 0) {
    it(`fresh random seeds for ${MINUTES} minutes`, async () => {
      const end = Date.now() + MINUTES * 60000;
      const failures: string[] = [];
      while (Date.now() < end) {
        const seed = Math.floor(Math.random() * 1e9);
        try {
          await run(seed);
        } catch (e) {
          failures.push(String((e as Error).message));
        }
      }
      assert.deepStrictEqual(failures, []);
    });
  } else {
    for (const seed of seeds) {
      it(`seed ${seed} (${STEPS} steps on ${pool[seed % pool.length].name})`, async () => run(seed));
    }
  }
});
