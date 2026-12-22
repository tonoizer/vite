import type * as fc from 'fast-check';

/**
 * Property runs are seeded so CI is reproducible. To explore new inputs:
 *
 *   FC_SEED=random FC_RUNS=20000 pnpm vitest run src/__tests__/properties --testTimeout=0
 *
 * `FC_SEED` takes a number or `random`; `FC_RUNS` replaces every property's run count.
 */
const seedEnv = process.env.FC_SEED;
const seed =
  seedEnv === 'random' ? Date.now() ^ (Math.random() * 0x7fffffff) : Number(seedEnv ?? 20261222);
const runsEnv = Number(process.env.FC_RUNS);

export function propertyParams<T>(numRuns: number): fc.Parameters<T> {
  return {
    seed,
    numRuns: Number.isFinite(runsEnv) && runsEnv > 0 ? runsEnv : numRuns,
    // Generated sources that are not valid syntax are discarded, not failed.
    maxSkipsPerRun: 1000,
  };
}
