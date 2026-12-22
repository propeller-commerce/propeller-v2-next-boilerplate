import { createHash } from 'node:crypto';
import { print, type DocumentNode } from 'graphql';

/** sha256 of the normalized (printed) document. */
export function documentHash(doc: DocumentNode): string {
  return createHash('sha256').update(print(doc)).digest('hex');
}
