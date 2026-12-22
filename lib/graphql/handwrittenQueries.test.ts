import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildSchema, parse, validate } from 'graphql';
import { VIEWER_QUERY } from '../auth/viewer.ts';
import { PSP_ORDER_QUERY } from '../psp/orderAccess.ts';
import { CART_LIMIT_QUERY, ORDER_OWNER_QUERY, ORDER_REQUEST_MUTATION, REFUSED_ORDER_MUTATIONS } from './orderEditorRouting.ts';
import { ORDER_ATTACHMENTS_QUERY } from '../orderAttachments/download.ts';
import * as REGISTER from '../account/register.ts';

// Refresh with scripts/update-propeller-schema.mjs when the API schema changes.
const schema = buildSchema(readFileSync(new URL('./__fixtures__/propeller-schema.graphql', import.meta.url), 'utf8'));
const errors = (query: string) => validate(schema, parse(query)).map((e) => e.message);

test('hand-written queries are valid against the Propeller schema', () => {
  for (const [name, query] of Object.entries({ VIEWER_QUERY, PSP_ORDER_QUERY, ORDER_OWNER_QUERY, CART_LIMIT_QUERY, ORDER_REQUEST_MUTATION, ORDER_ATTACHMENTS_QUERY })) {
    assert.deepEqual(errors(query), [], name);
  }
});

test('the registration documents are valid against the Propeller schema', () => {
  const documents = Object.entries(REGISTER).filter(([, v]) => typeof v === 'string');
  assert.equal(documents.length, 14);
  for (const [name, query] of documents) assert.deepEqual(errors(query as string), [], name);
});

test("the proxy refuses every order and tender mutation but the checkout's orderSetStatus", () => {
  const orderMutations = Object.keys(schema.getMutationType()!.getFields()).filter((f) => /^(order(?!list)|tender)/.test(f));
  assert.deepEqual(orderMutations.filter((f) => f !== 'orderSetStatus').sort(), [...REFUSED_ORDER_MUTATIONS].sort());
});

test('the schema check catches a field the API does not have', () => {
  assert.notDeepEqual(errors('query q($orderId: Int) { order(orderId: $orderId) { orderId } }'), []);
});
