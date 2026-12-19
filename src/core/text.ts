// Small German text helpers shared by the checks.

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function formatNumber(value: number): string {
  return value.toLocaleString("de-DE");
}

export function plural(count: number, one: string, many: string): string {
  return `${formatNumber(count)} ${count === 1 ? one : many}`;
}

/** „A“, „B“ und 3 weitere: keeps details short for long lists. */
export function quoteList(items: readonly string[], max = 5): string {
  const shown = items.slice(0, max).map((item) => `„${item}“`);
  const rest = items.length - shown.length;
  if (rest > 0) return `${shown.join(", ")} und ${formatNumber(rest)} weitere`;
  if (shown.length < 2) return shown.join("");
  return `${shown.slice(0, -1).join(", ")} und ${shown[shown.length - 1]}`;
}
