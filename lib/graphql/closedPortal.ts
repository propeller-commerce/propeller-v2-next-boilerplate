import { Kind, type DocumentNode, type SelectionSetNode } from 'graphql';

/** Root fields a closed shop answers for a visitor it does not know: signing in, registering, password reset. */
export const VISITOR_ROOT_FIELDS: ReadonlySet<string> = new Set([
  '__typename',
  'viewer',
  'channel',
  'login',
  'exchangeRefreshToken',
  'magicTokenLogin',
  'triggerPasswordSendResetEmailEvent',
  'companyCreate',
  'companyAddressCreate',
  'contactRegister',
  'customerRegister',
  'customerAddressCreate',
  'triggerContactSendWelcomeEmailEvent',
  'triggerCustomerSendWelcomeEmailEvent',
]);

/** Root field names of every operation in a document (fragments spread at the root included); null for an unknown fragment. */
export function rootFields(doc: DocumentNode): Set<string> | null {
  const fragments = new Map<string, SelectionSetNode>();
  for (const def of doc.definitions) {
    if (def.kind === Kind.FRAGMENT_DEFINITION) fragments.set(def.name.value, def.selectionSet);
  }
  const names = new Set<string>();
  const seen = new Set<string>();
  const visit = (set: SelectionSetNode): boolean =>
    set.selections.every((sel) => {
      if (sel.kind === Kind.FIELD) {
        names.add(sel.name.value);
        return true;
      }
      if (sel.kind === Kind.INLINE_FRAGMENT) return visit(sel.selectionSet);
      if (seen.has(sel.name.value)) return true;
      seen.add(sel.name.value);
      const frag = fragments.get(sel.name.value);
      return frag ? visit(frag) : false;
    });
  for (const def of doc.definitions) {
    if (def.kind === Kind.OPERATION_DEFINITION && !visit(def.selectionSet)) return null;
  }
  return names;
}

/** Whether a closed shop refuses this document to a visitor: any root field outside the allowlist, any operation type. */
export function refusedToVisitor(doc: DocumentNode): boolean {
  const names = rootFields(doc);
  return !names || [...names].some((n) => !VISITOR_ROOT_FIELDS.has(n));
}
