import { defineConfig } from 'vitest/config';

export default defineConfig({
  build: {
    target: 'es2020',
  },
  test: {
    /**
     * Two projects, because the two halves of this repository are compiled
     * against different types.
     *
     * `tests/unit` is browser code under the root `tsconfig.json`, which types
     * it with `vite/client` and the DOM. `worker/tests` is Workers code under
     * `worker/tsconfig.json`, which is the only place `DurableObjectNamespace`
     * and its siblings exist — a test that drives `worker/table.ts` cannot
     * type-check anywhere else. Vitest runs both in node; the split is what
     * lets `npm run build` check each with the types it actually has.
     *
     * `tools` is the third: node code with no DOM and no Workers types,
     * under `tools/audit-evidence/tsconfig.json`. It is not part of the
     * game — it audits the review record — but it is checked and tested
     * here rather than left as an unchecked script.
     */
    projects: [
      { test: { name: 'unit', include: ['tests/unit/**/*.test.ts'] } },
      { test: { name: 'worker', include: ['worker/tests/**/*.test.ts'] } },
      { test: { name: 'tools', include: ['tools/**/*.test.ts'] } },
    ],
  },
});
