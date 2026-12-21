// Small text helper shared by the checks.

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
