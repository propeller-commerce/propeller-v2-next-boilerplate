import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { parse } from 'graphql';
import { inspectDocument } from './priceGate.ts';
import {
  cartOverLimit,
  cartProcessAlone,
  createHeldOrders,
  createSpentLog,
  heldForLimit,
  holdPlacedOrder,
  isLimitChecked,
  LIMIT_REFUSALS,
  OVER_LIMIT_FLAG,
  purchaseLimitCheck,
  readSingleField,
  recheckPlacedOrder,
  signLastOrder,
  UNCHECKED_FLAG,
  verifyLastOrderState,
  type LimitContext,
  type PurchaserViewer,
} from './orderEditorRouting.ts';

// Run with:  npm test

// The installed SDK's own documents: what the shop sends through /api/graphql.
const OPS = 'node_modules/@propeller-commerce/propeller-sdk-v2/dist/esm/generated/operations/';
const sdkDocument = async (name: string): Promise<string> =>
  (await import(pathToFileURL(`${process.cwd()}/${OPS}${name}.js`).href)).document;

const SIGN = { key: 'cookie-signing-test-key', now: 1_000_000_000_000 };
const purchaser = { type: 'Contact', userId: 73, companyId: 11, companyIds: [11, 12], purchaserLimits: [{ companyId: 11, limit: 500 }] };
const cartAnswer = (totalNet: number, extra: Record<string, unknown> = {}) => ({
  data: { cart: { contactId: 73, companyId: 11, purchaseAuthorizationRequired: true, total: { totalNet }, ...extra } },
});
const orderAnswer = (net: number) => ({ data: { order: { status: 'QUOTATION', userId: 73, companyId: 11, total: { net } } } });

function limitCtx(
  extra: Partial<Omit<LimitContext, 'viewer'>> & { viewer?: PurchaserViewer | null | (() => Promise<PurchaserViewer | null>) } = {},
): LimitContext & { reads: string[] } {
  const reads: string[] = [];
  const { viewer = purchaser, ...rest } = extra;
  return {
    lastOrder: null,
    readCart: async () => {
      reads.push('cart');
      return cartAnswer(600);
    },
    readOrder: async () => {
      reads.push('order');
      return orderAnswer(600);
    },
    readCartAsEditor: async () => {
      reads.push('cart as editor');
      return cartAnswer(600);
    },
    sdkCartProcess: true,
    reads,
    ...rest,
    viewer: typeof viewer === 'function' ? viewer : async () => viewer,
  };
}

const check = async (doc: string, variables: unknown, ctx: LimitContext) =>
  purchaseLimitCheck(readSingleField(parse(doc)), variables, ctx);

// The checkout's orderSetStatus input (react-ui / vue-ui placeOrder).
const placeInput = (orderId: number, status: string) => ({
  input: { orderId, status, payStatus: 'OPEN', sendOrderConfirmationEmail: true, addPDFAttachment: true, triggerOrderSendConfirmEvent: true, deleteCart: true },
});
const lookupDown = async (): Promise<PurchaserViewer | null> => {
  throw new Error('viewer lookup 502');
};
const NEW = { id: 'c1', input: { orderStatus: 'NEW' } };

test('cartProcess to an order above the limit is refused; a quote request is marked', async () => {
  const doc = await sdkDocument('cartProcess');
  for (const orderStatus of ['NEW', 'UNFINISHED']) {
    assert.equal(await check(doc, { id: 'c1', input: { orderStatus } }, limitCtx()), 'refuse-order', orderStatus);
  }
  assert.equal(await check(doc, { id: 'c1', input: { orderStatus: 'REQUEST' } }, limitCtx()), 'mark');
});

test("an unreadable cart is refused for a contact; for anyone else it goes on only when it is nobody's", async () => {
  const doc = await sdkDocument('cartProcess');
  const readCart = async () => {
    throw new Error('down');
  };
  assert.equal(await check(doc, NEW, limitCtx({ readCart })), 'refuse-unchecked');
  assert.equal(await check(doc, NEW, limitCtx({ readCart, viewer: { type: 'Contact', userId: 74, companyId: 11 } })), 'refuse-unchecked');
  // Whose it is, asked with the order-editor key: a guest's or customer's cart goes on.
  const guestCart = async () => cartAnswer(9999, { contactId: null, companyId: null });
  for (const viewer of [{ type: 'Customer', userId: 9 }, null]) {
    assert.equal(await check(doc, NEW, limitCtx({ readCart, viewer, readCartAsEditor: guestCart })), 'ok');
    // A contact's or a company's cart, or one the order-editor key can't read either: refused.
    assert.equal(await check(doc, NEW, limitCtx({ readCart, viewer })), 'refuse-unchecked');
    assert.equal(await check(doc, NEW, limitCtx({ readCart, viewer, readCartAsEditor: async () => cartAnswer(1, { contactId: null }) })), 'refuse-unchecked');
    assert.equal(await check(doc, NEW, limitCtx({ readCart, viewer, readCartAsEditor: async () => ({ data: { cart: null } }) })), 'refuse-unchecked');
    assert.equal(await check(doc, NEW, limitCtx({ readCart, viewer, readCartAsEditor: readCart })), 'refuse-unchecked');
  }
});

test("every purchaser's cartProcess that passes is rechecked after processing, an exempted cart too", async () => {
  const doc = await sdkDocument('cartProcess');
  assert.equal(await check(doc, NEW, limitCtx({ readCart: async () => cartAnswer(500) })), 'recheck');
  // The flag follows the total on the API: below the limit it is false, and the cart can still grow.
  assert.equal(await check(doc, NEW, limitCtx({ readCart: async () => cartAnswer(400, { purchaseAuthorizationRequired: false }) })), 'recheck');
  // Above the limit with the flag false (approved): passes, but may not grow either.
  assert.equal(await check(doc, NEW, limitCtx({ readCart: async () => cartAnswer(600, { purchaseAuthorizationRequired: false }) })), 'recheck');
  // Another company's cart has no limit now, but may be switched to one before processing.
  assert.equal(await check(doc, NEW, limitCtx({ readCart: async () => cartAnswer(600, { companyId: 12 }) })), 'recheck');
  // A quote request within the limit too: its order could otherwise be set to NEW afterwards.
  assert.equal(await check(doc, { id: 'c1', input: { orderStatus: 'REQUEST' } }, limitCtx({ readCart: async () => cartAnswer(500) })), 'recheck');
});

test("the recheck reads the order back by the answer's cartOrderId, so only the SDK's own document gets one", async () => {
  const doc = await sdkDocument('cartProcess');
  assert.equal(await check(doc, NEW, limitCtx({ readCart: async () => cartAnswer(500) })), 'recheck');
  assert.equal(await check(doc, NEW, limitCtx({ readCart: async () => cartAnswer(500), sdkCartProcess: false })), 'refuse-unchecked');
  // Above the limit a quote request needs no recheck: it is held as it is.
  assert.equal(await check(doc, { id: 'c1', input: { orderStatus: 'REQUEST' } }, limitCtx({ sdkCartProcess: false })), 'mark');
});

test('a non-purchaser, a customer and a guest pass on their own carts', async () => {
  const doc = await sdkDocument('cartProcess');
  const cases: [PurchaserViewer | null, number | null, number | null][] = [
    [{ type: 'Contact', userId: 74, companyId: 11, companyIds: [11] }, 74, 11],
    [{ type: 'Customer', userId: 9 }, null, null],
    [null, null, null],
  ];
  for (const [viewer, contactId, companyId] of cases) {
    const ctx = limitCtx({ viewer, readCart: async () => cartAnswer(9999, { contactId, companyId }) });
    assert.equal(await check(doc, NEW, ctx), 'ok');
    assert.equal(await check(await sdkDocument('orderSetStatus'), placeInput(9, 'NEW'), { ...ctx, lastOrder: { orderId: 9, used: '' } }), 'ok');
  }
});

test("a contact's or a company's cart is processed only with that contact's session, in that company", async () => {
  const doc = await sdkDocument('cartProcess');
  const viewers: (PurchaserViewer | null)[] = [null, { type: 'Customer', userId: 73 }, { type: 'Contact', userId: 74, companyId: 11, companyIds: [11] }];
  for (const viewer of viewers) {
    const ctx = limitCtx({ viewer, readCart: async () => cartAnswer(1) });
    assert.equal(await check(doc, { id: 'c1', input: { orderStatus: 'REQUEST' } }, ctx), 'refuse-unchecked', JSON.stringify(viewer));
  }
  // A company's cart without a contact: not without a session, nor for a contact outside the company.
  const companyCart = async () => cartAnswer(1, { contactId: null, companyId: 11 });
  for (const viewer of [null, { type: 'Customer', userId: 9 }, { type: 'Contact', userId: 80, companyId: 40, companyIds: [40] }]) {
    assert.equal(await check(doc, NEW, limitCtx({ viewer, readCart: companyCart })), 'refuse-unchecked', JSON.stringify(viewer));
  }
  assert.equal(await check(doc, NEW, limitCtx({ readCart: companyCart })), 'recheck');
  assert.equal(await check(doc, NEW, limitCtx({ viewer: { type: 'Contact', userId: 80, companyId: 40, companyIds: [40, 11] }, readCart: companyCart })), 'ok');
  // ... or a manager of it.
  assert.equal(await check(doc, NEW, limitCtx({ viewer: { type: 'Contact', userId: 80, companyId: 40, companyIds: [40], managerCompanyIds: [11] }, readCart: companyCart })), 'ok');
  // The contact's own cart in a company its (short) list lacks: upstream scopes the cart, so it goes on.
  const ownCart = async () => cartAnswer(1, { contactId: 73, companyId: 55 });
  assert.equal(await check(doc, NEW, limitCtx({ viewer: { ...purchaser, companyIds: [11] }, readCart: ownCart })), 'recheck');
});

test('a failed viewer lookup refuses instead of skipping the check', async () => {
  assert.equal(await check(await sdkDocument('cartProcess'), NEW, limitCtx({ viewer: lookupDown })), 'refuse-unchecked');
  assert.equal(await check(await sdkDocument('orderSetStatus'), { input: { orderId: 42, status: 'NEW' } }, limitCtx({ viewer: lookupDown })), 'refuse-unchecked');
});

test('a cart id that is not a string is refused; a declared default is resolved', async () => {
  const doc = await sdkDocument('cartProcess');
  assert.equal(await check(doc, { input: { orderStatus: 'NEW' } }, limitCtx()), 'refuse-unchecked');
  const ctx = limitCtx();
  const withDefault = 'mutation p($id: String = "c1", $input: CartProcessInput!) { cartProcess(id: $id, input: $input) { cartOrderId } }';
  assert.equal(await check(withDefault, { input: { orderStatus: 'NEW' } }, ctx), 'refuse-order');
  assert.deepEqual(ctx.reads, ['cart']);
});

test('a held order can only be set to REQUEST, by anyone', async () => {
  const doc = await sdkDocument('orderSetStatus');
  for (const [flag, refusal] of [[OVER_LIMIT_FLAG, 'refuse-order'], [UNCHECKED_FLAG, 'refuse-unchecked']]) {
    const lastOrder = { orderId: 9, used: flag };
    for (const viewer of [purchaser, null, { type: 'Customer', userId: 9 }]) {
      for (const status of ['NEW', 'UNFINISHED']) {
        assert.equal(await check(doc, placeInput(9, status), limitCtx({ viewer, lastOrder })), refusal, `${flag} ${status}`);
      }
      // Exactly { orderId, status: NEW } with the cookie: refused too.
      assert.equal(await check(doc, { input: { orderId: 9, status: 'NEW' } }, limitCtx({ viewer, lastOrder })), refusal);
      assert.equal(await check(doc, placeInput(9, 'REQUEST'), limitCtx({ viewer, lastOrder })), 'ok');
    }
  }
  // An order processed within the limit checks out.
  assert.equal(await check(doc, placeInput(9, 'NEW'), limitCtx({ lastOrder: { orderId: 9, used: '' } })), 'ok');
});

test('quote acceptance reads the order once and compares its total incl. VAT', async () => {
  const doc = await sdkDocument('orderSetStatus');
  const accept = { input: { orderId: 42, status: 'NEW' } };
  const over = limitCtx();
  assert.equal(await check(doc, accept, over), 'refuse-quote');
  assert.deepEqual(over.reads, ['order']);
  assert.equal(await check(doc, accept, limitCtx({ readOrder: async () => orderAnswer(500) })), 'ok');
  assert.equal(await check(doc, accept, limitCtx({ readOrder: async () => { throw new Error('down'); } })), 'refuse-unchecked');
});

test('every refusal has its own message', () => {
  const messages = (['refuse-order', 'refuse-quote', 'refuse-unchecked'] as const).map((r) => LIMIT_REFUSALS[r]);
  assert.equal(new Set(messages).size, 3);
  assert.ok(messages.every((m) => typeof m === 'string' && m.length > 0));
  for (const r of ['ok', 'mark', 'recheck'] as const) assert.equal(LIMIT_REFUSALS[r], undefined);
});

test('cartOverLimit falls back to the viewer company and treats a missing total as over', () => {
  assert.equal(cartOverLimit(cartAnswer(600, { companyId: null }), purchaser), true);
  assert.equal(cartOverLimit({ data: { cart: { companyId: 11, total: null } } }, purchaser), true);
  assert.equal(cartOverLimit({ data: { cart: { companyId: 11, total: { totalNet: null } } } }, purchaser), true);
  assert.equal(cartOverLimit({ data: { cart: null } }, purchaser), true);
  const zero = { ...purchaser, purchaserLimits: [{ companyId: 11, limit: 0 }] };
  assert.equal(cartOverLimit(cartAnswer(1), zero), true);
});

test('the recheck holds an order above the limit, or above an exempted cart it grew from, or unreadable', async () => {
  const demoted: number[] = [];
  const setRequest = async (orderId: number) => {
    demoted.push(orderId);
  };
  const order = (net: unknown, companyId: unknown = 11) => async () => ({ data: { order: { companyId, total: { net } } } });
  const recheck = (id: number, read: () => Promise<unknown>, checked: unknown = cartAnswer(400)) =>
    recheckPlacedOrder(id, purchaser, checked, read, setRequest);
  assert.equal(await recheck(77, order(500)), '');
  // Another company with no limit; the order of an exempted 600 cart at 600.
  assert.equal(await recheck(77, order(900, 12)), '');
  assert.equal(await recheck(77, order(600), cartAnswer(600, { purchaseAuthorizationRequired: false })), '');
  // An approved cart's order may round a few cents above its total; any other order not above the limit.
  assert.equal(await recheck(77, order(600.04), cartAnswer(600, { purchaseAuthorizationRequired: false })), '');
  assert.equal(await recheck(77, order(500), cartAnswer(499.95)), '');
  assert.deepEqual(demoted, []);
  assert.equal(await recheck(74, order(500.9), cartAnswer(499.95)), OVER_LIMIT_FLAG);
  assert.equal(await recheck(75, order(500.01), cartAnswer(400, { purchaseAuthorizationRequired: false })), OVER_LIMIT_FLAG);
  assert.equal(await recheck(73, order(600.1), cartAnswer(600, { purchaseAuthorizationRequired: false })), OVER_LIMIT_FLAG);
  assert.equal(await recheck(70, order(501)), OVER_LIMIT_FLAG);
  // Grown past the exempted cart; switched from a company without a limit into one.
  assert.equal(await recheck(71, order(650), cartAnswer(600, { purchaseAuthorizationRequired: false })), OVER_LIMIT_FLAG);
  assert.equal(await recheck(72, order(600), cartAnswer(600, { companyId: 12 })), OVER_LIMIT_FLAG);
  // No company on the order: the contact's default company. No total: over.
  assert.equal(await recheck(78, order(501, null)), OVER_LIMIT_FLAG);
  assert.equal(await recheck(79, order(undefined)), OVER_LIMIT_FLAG);
  // Read twice before giving up; unreadable both times: held as unchecked.
  let reads = 0;
  const flaky = async () => (++reads === 1 ? Promise.reject(new Error('down')) : { data: { order: { companyId: 11, total: { net: 100 } } } });
  assert.equal(await recheck(81, flaky), '');
  assert.equal(reads, 2);
  assert.equal(await recheck(80, async () => { throw new Error('down'); }), UNCHECKED_FLAG);
  assert.deepEqual(demoted, [74, 75, 73, 70, 71, 72, 78, 79, 80]);
});

test('a placed order is held provisionally from the moment its id is known until the recheck says', async () => {
  const held = createSpentLog();
  let seen = '';
  // While the recheck runs (reads, REQUEST calls), the order is already held as unchecked.
  assert.equal(await holdPlacedOrder(held, 1, 'recheck', async () => ((seen = held.flags(1)), '')), '');
  assert.equal(seen, UNCHECKED_FLAG);
  assert.equal(held.flags(1), '');
  assert.equal(await holdPlacedOrder(held, 2, 'recheck', async () => OVER_LIMIT_FLAG), OVER_LIMIT_FLAG);
  assert.equal(held.flags(2), OVER_LIMIT_FLAG);
  assert.equal(await holdPlacedOrder(held, 3, 'recheck', async () => UNCHECKED_FLAG), UNCHECKED_FLAG);
  assert.equal(held.flags(3), UNCHECKED_FLAG);
  assert.equal(await holdPlacedOrder(held, 4, 'mark', async () => assert.fail('no recheck for a quote request')), OVER_LIMIT_FLAG);
  assert.equal(held.flags(4), OVER_LIMIT_FLAG);
  assert.equal(await holdPlacedOrder(held, 5, 'ok', async () => assert.fail('no recheck')), '');
  assert.equal(held.flags(5), '');
});

test('a checkout step is never resent with a token refreshed after its 401', async () => {
  assert.equal(isLimitChecked(readSingleField(parse(await sdkDocument('cartProcess')))), true);
  assert.equal(isLimitChecked(readSingleField(parse(await sdkDocument('orderSetStatus')))), true);
  assert.equal(isLimitChecked(readSingleField(parse('query { viewer { __typename } }'))), false);
  assert.equal(isLimitChecked(readSingleField(parse('mutation { cartUpdate(id: "c1", input: {}) { cartId } }'))), false);
  assert.equal(isLimitChecked(null), false);
});

test('a held order is never paid, with or without its last-order cookie', () => {
  const held = createSpentLog();
  assert.equal(heldForLimit(4711, signLastOrder(4711, OVER_LIMIT_FLAG, SIGN)!, held, SIGN), true);
  assert.equal(heldForLimit(4711, signLastOrder(4711, `s${UNCHECKED_FLAG}`, SIGN)!, held, SIGN), true);
  assert.equal(heldForLimit(4711, signLastOrder(4711, 's', SIGN)!, held, SIGN), false);
  // Another order's cookie says nothing about this one; the process's own record does.
  assert.equal(heldForLimit(4711, signLastOrder(4712, OVER_LIMIT_FLAG, SIGN)!, held, SIGN), false);
  held.add(4711, OVER_LIMIT_FLAG);
  assert.equal(heldForLimit(4711, undefined, held, SIGN), true);
});

test('a hold outlives its last-order cookie: kept 30 days, size-capped', () => {
  let t = 0;
  const held = createHeldOrders({ now: () => t, maxEntries: 2 });
  held.add(4711, OVER_LIMIT_FLAG);
  t += 2 * 60 * 60 * 1000;
  // Past the cookie's hour, and with the next order's cookie in the browser: still held.
  assert.equal(heldForLimit(4711, signLastOrder(4712, '', SIGN)!, held, SIGN), true);
  t += 31 * 24 * 60 * 60 * 1000;
  assert.equal(heldForLimit(4711, undefined, held, SIGN), false);
  held.add(1, OVER_LIMIT_FLAG);
  held.add(2, OVER_LIMIT_FLAG);
  held.add(3, UNCHECKED_FLAG);
  assert.equal(held.flags(1), '');
  assert.equal(held.flags(3), UNCHECKED_FLAG);
});

test('the last-order cookie carries the hold flags', () => {
  const marked = signLastOrder(4711, OVER_LIMIT_FLAG, SIGN)!;
  assert.deepEqual(verifyLastOrderState(marked, SIGN), { orderId: 4711, used: 'l' });
  const spent = signLastOrder(4711, 'lsqcu', SIGN)!;
  assert.deepEqual(verifyLastOrderState(spent, SIGN), { orderId: 4711, used: 'lsqcu' });
});

test('cartProcess runs only as the one mutation field, so the limit check always sees it', async () => {
  const alone = (doc: string) => cartProcessAlone(readSingleField(parse(doc)), inspectDocument(parse(doc)).fields);
  assert.equal(alone(await sdkDocument('cartProcess')), true);
  assert.equal(alone('mutation { cartProcess(id: "c1", input: { orderStatus: "NEW" }) { cartOrderId } __typename }'), true);
  assert.equal(alone('mutation { a: cartProcess(id: "c1", input: { orderStatus: "NEW" }) { cartOrderId } b: cartProcess(id: "c2", input: { orderStatus: "NEW" }) { cartOrderId } }'), false);
  assert.equal(alone('mutation { ...F } fragment F on Mutation { cartProcess(id: "c1", input: { orderStatus: "NEW" }) { cartOrderId } }'), false);
  assert.equal(alone('query { viewer { __typename } }'), true);
});

test('cartValidateAndProcess, which places an order past the check, is never forwarded', () => {
  const alone = (doc: string) => cartProcessAlone(readSingleField(parse(doc)), inspectDocument(parse(doc)).fields);
  assert.equal(alone('mutation m($id: String!, $input: CartProcessInput!) { cartValidateAndProcess(id: $id, input: $input) { __typename } }'), false);
  assert.equal(alone('mutation { x: cartValidateAndProcess(id: "c1", input: { orderStatus: "NEW" }) { __typename } }'), false);
});
