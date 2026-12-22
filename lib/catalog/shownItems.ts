type Named = { names?: ReadonlyArray<{ language?: string | null }> | null };

/**
 * The items ProductGrid shows of a page. The server's seeded page (`seeded`) is shown as given;
 * a page the grid fetched itself drops items that have names but none in `language`, compared
 * case-insensitively (react-ui useProductSearch's filterByLanguage, which it does not export).
 */
export function shownItems<T extends Named>(
  items: readonly T[] | null | undefined,
  language: string,
  seeded: boolean
): readonly T[] {
  if (!items) return [];
  if (seeded || !language) return items;
  const target = language.toUpperCase();
  return items.filter(
    (item) => !item.names?.length || item.names.some((n) => (n.language || '').toUpperCase() === target)
  );
}
