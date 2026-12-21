// Merely touching localStorage throws when the browser blocks site data; the options and the language are then not remembered
export function browserStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}
