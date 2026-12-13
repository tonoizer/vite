/**
 * Run count for property tests: a quick default in `pnpm test`, deeper with
 * `FC_NUM_RUNS=20000 pnpm test`.
 */
export function numRuns(defaultRuns: number): number {
  const configured = Number(process.env.FC_NUM_RUNS);
  return Number.isInteger(configured) && configured > 0 ? configured : defaultRuns;
}
