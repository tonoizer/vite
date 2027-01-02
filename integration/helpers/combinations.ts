/**
 * Combines options for tests that use one app with many of them. Every pair of values is in at least
 * one combination, because most bugs need two options and few need three.
 */
type Options = Record<string, readonly (string | undefined)[]>;
type Combination<T extends Options> = { [Key in keyof T]: T[Key][number] };

export function getCombinations<const T extends Options>(options: T): Combination<T>[] {
  const values = Object.entries(options).map(([key, list]) =>
    list.map((value) => ({ key, value }))
  );
  type Value = (typeof values)[number][number];
  const missing = new Map<Value, Set<Value>>();
  for (const list of values) {
    const others = values.filter((other) => other !== list).flat();
    for (const value of list) missing.set(value, new Set(others));
  }

  const combinations: Combination<T>[] = [];
  let next: [Value, Set<Value>] | undefined;
  while ((next = [...missing].find(([, others]) => others.size))) {
    const chosen = [next[0], [...next[1]][0]];
    for (const list of values) {
      if (chosen.some((value) => list.includes(value))) continue;
      const count = (value: Value) =>
        chosen.filter((other) => missing.get(other)!.has(value)).length;
      chosen.push(list.reduce((best, value) => (count(value) > count(best) ? value : best)));
    }
    for (const value of chosen) for (const other of chosen) missing.get(value)!.delete(other);
    combinations.push(
      Object.fromEntries(chosen.map(({ key, value }) => [key, value])) as Combination<T>
    );
  }
  return combinations;
}
