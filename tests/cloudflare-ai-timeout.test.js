import test from 'node:test';
import assert from 'node:assert/strict';
import { generateWorkersAIText } from '../worker/src/ai/cloudflare.js';

test('Workers AI generation fails fast when the provider does not resolve', async () => {
  const env = {
    AI_BILLING_MODE: 'zero',
    WORKERS_AI_FREE_PLAN_CONFIRMED: 'true',
    WORKERS_AI_PRIMARY_ENABLED: 'true',
    AI: {
      run: () => new Promise(() => {}),
    },
  };

  await assert.rejects(
    generateWorkersAIText(env, {
      contents: [{ role: 'user', parts: [{ text: 'آزمون' }] }],
      timeoutMs: 10,
    }),
    (error) => error?.code === 'AI_PROVIDER_TIMEOUT' && error?.status === 503,
  );
});
