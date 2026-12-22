/** The manufacturer name from the route segment, untrimmed (the listing matches it exactly); a malformed escape stays as-is. */
export function decodeBrand(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}
