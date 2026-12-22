import {
  Kind,
  parse,
  type DocumentNode,
  type FieldNode,
  type OperationDefinitionNode,
  type ValueNode,
} from 'graphql';
import { signCookieValue, verifyCookieValue, type SignOptions } from '../http/signedCookie.ts';
import { documentHash } from './documentHash.ts';

// Order-editor key routing from the parsed document, never from operationName.

// Checkout mutations the backend authorizes only under the order-editor key. Elevated only for
// the order this browser just placed (signed last-order cookie), once each. passwordResetLink is
// never elevated: it returns the reset URL to the caller, which would hand out any account.
export const ORDER_EDITOR_MUTATION_FIELDS: ReadonlySet<string> = new Set([
  'orderSetStatus',
  'triggerQuoteSendRequest',
  'triggerOrderSendConfirm',
]);
// Each runs at most once per order: its flag goes into the signed cookie and the server's spent log.
const MUTATION_FLAG: Record<string, string> = {
  orderSetStatus: 's',
  triggerQuoteSendRequest: 'q',
  triggerOrderSendConfirm: 'c',
};
// Elevated only for the order-editor client of an authorization manager of input.parentId's company.
export const CONTACT_REGISTER_FIELD = 'contactRegister';

// sha256 of print(parse(document)) of the installed SDK's documents the shop sends for the elevated
// mutations (react-ui placeOrder and QuoteActions, authorization settings' registerContact);
// sdkDocuments.test.ts checks them. Only these get the order-editor key: it would resolve any
// selection on the returned object (`orderSetStatus(…) { company { contacts { … } } }`).
export const ELEVATED_MUTATION_DOCUMENT_HASHES: Readonly<Record<string, string>> = {
  orderSetStatus: '7c84383485efcd2ea7f81d4965794ebee5284decfec084f22034b2ee0d8f4ec4',
  triggerQuoteSendRequest: '34f4860120011946647baa8b540dbc95e7cd08468523bc6aa15efae54d3189f4',
  triggerOrderSendConfirm: '379c5f6817ecd10f6bd1cd0fc6b8cae0a4730e677e5821a9406433f867a5fcd7',
  contactRegister: '9f28531426c7666cb89ced494d4c3e673285950519bafeb0801ebfa488870194',
};
// ponytail: the contactRegister document of SDK 0.19, accepted next to the current one (PWP-1165). Delete it once
// every app installs SDK 0.21.
export const PREVIOUS_CONTACT_REGISTER_DOCUMENT_HASH = '7abc947729c6e1d20cb1049c380569402add63473ad54a6cb84e0fbfc2413137';
const ELEVATED_HASHES = new Set([...Object.values(ELEVATED_MUTATION_DOCUMENT_HASHES), PREVIOUS_CONTACT_REGISTER_DOCUMENT_HASH]);

/** Whether the document is exactly one of the shop's own elevated mutation documents. */
export function isKnownElevatedMutation(doc: DocumentNode): boolean {
  return ELEVATED_HASHES.has(documentHash(doc));
}

export const LAST_ORDER_COOKIE = 'propeller_last_order';
export const LAST_ORDER_MAX_AGE = 60 * 60;
const LAST_ORDER_PURPOSE = 'last-order';

export interface SingleField {
  operation: 'query' | 'mutation' | 'subscription';
  definition: OperationDefinitionNode;
  field: FieldNode;
}

export interface LastOrder {
  orderId: number;
  // Flags of the elevated mutations already run for that order.
  used: string;
}

export interface RoutingContext {
  single: SingleField | null;
  variables: unknown;
  // From a verified last-order cookie, its flags merged with the server's spent log.
  lastOrder: LastOrder | null;
}

/** The parsed document, or null when `query` isn't a string or doesn't parse. Parse once, share the AST. */
export function parseDocument(query: unknown): DocumentNode | null {
  if (typeof query !== 'string') return null;
  try {
    return parse(query, { noLocation: true });
  } catch {
    return null;
  }
}

/** The one operation's one top-level field (ignoring __typename), or null. */
export function readSingleField(doc: DocumentNode | null): SingleField | null {
  if (!doc) return null;
  const operations = doc.definitions.filter(
    (d): d is OperationDefinitionNode => d.kind === Kind.OPERATION_DEFINITION,
  );
  if (operations.length !== 1) return null;
  const definition = operations[0];
  const selections = definition.selectionSet.selections.filter(
    (s) => !(s.kind === Kind.FIELD && s.name.value === '__typename'),
  );
  if (selections.length !== 1 || selections[0].kind !== Kind.FIELD) return null;
  return { operation: definition.operation, definition, field: selections[0] };
}

/** The value of the single field's argument `name`, variables and defaults resolved. */
export function resolveArgument(single: SingleField, name: string, variables: unknown): unknown {
  const arg = single.field.arguments?.find((a) => a.name.value === name);
  if (!arg) return undefined;
  return resolveValue(arg.value, single.definition, variables);
}

function resolveValue(node: ValueNode, definition: OperationDefinitionNode, variables: unknown): unknown {
  switch (node.kind) {
    case Kind.VARIABLE: {
      const vars = variables && typeof variables === 'object' ? (variables as Record<string, unknown>) : {};
      const varName = node.name.value;
      if (Object.prototype.hasOwnProperty.call(vars, varName)) return vars[varName];
      const fallback = definition.variableDefinitions?.find((v) => v.variable.name.value === varName)?.defaultValue;
      return fallback ? resolveValue(fallback, definition, {}) : undefined;
    }
    case Kind.INT:
    case Kind.FLOAT:
      return Number(node.value);
    case Kind.STRING:
    case Kind.ENUM:
      return node.value;
    case Kind.BOOLEAN:
      return node.value;
    case Kind.NULL:
      return null;
    case Kind.OBJECT:
      return Object.fromEntries(node.fields.map((f) => [f.name.value, resolveValue(f.value, definition, variables)]));
    default:
      // Lists: a non-null value that never matches an id.
      return node.kind;
  }
}

/** The `input` argument of the single field as a plain object; null when absent or not an object. */
export function inputArgument(single: SingleField, variables: unknown): Record<string, unknown> | null {
  const input = resolveArgument(single, 'input', variables);
  return input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
}

/** A positive integer id from a number or a digits-only string, else null. */
export function toId(raw: unknown): number | null {
  const id = typeof raw === 'number' ? raw : typeof raw === 'string' && /^\d{1,15}$/.test(raw) ? Number(raw) : NaN;
  return Number.isInteger(id) && id > 0 ? id : null;
}

// The checkout sets a new order to NEW (order), REQUEST (quote request) or UNFINISHED (PSP
// payment pending), payment OPEN; nothing else is elevated.
const CHECKOUT_STATUSES = new Set(['NEW', 'REQUEST', 'UNFINISHED']);
const CHECKOUT_PAY_STATUSES = new Set([undefined, null, 'OPEN']);

function isCheckoutStatus(input: Record<string, unknown>): boolean {
  return CHECKOUT_STATUSES.has(input.status as string) && CHECKOUT_PAY_STATUSES.has(input.payStatus as string);
}

/** The single field asks for `lastOrderId` by id, not by UUID. */
export function isRequestedLastOrder(single: SingleField, variables: unknown, lastOrderId: number): boolean {
  if (toId(resolveArgument(single, 'orderId', variables)) !== lastOrderId) return false;
  // A UUID lookup could resolve a different order.
  const uuid = resolveArgument(single, 'orderUUID', variables);
  return uuid === undefined || uuid === null;
}

/** Cookie-bound elevation of the checkout mutations. Order reads are decided in orderReadRouting.ts. */
export function shouldUseOrderEditorKey(ctx: RoutingContext): boolean {
  const { single, lastOrder } = ctx;
  if (!single || !lastOrder) return false;
  const name = single.field.name.value;
  if (single.operation === 'mutation' && ORDER_EDITOR_MUTATION_FIELDS.has(name)) {
    if (lastOrder.used.includes(MUTATION_FLAG[name])) return false;
    const input = inputArgument(single, ctx.variables);
    if (!input || toId(input.orderId) !== lastOrder.orderId) return false;
    return name !== 'orderSetStatus' || isCheckoutStatus(input);
  }
  return false;
}

/** The flag to spend once this document ran with the editor key for the last order, else null. */
export function elevatedMutationFlag(single: SingleField | null): string | null {
  if (!single || single.operation !== 'mutation') return null;
  return MUTATION_FLAG[single.field.name.value] ?? null;
}

/** `input.parentId` of a single contactRegister mutation, else null. */
export function contactRegisterParentId(single: SingleField | null, variables: unknown): number | null {
  if (!single || single.operation !== 'mutation' || single.field.name.value !== CONTACT_REGISTER_FIELD) return null;
  const input = inputArgument(single, variables);
  return input ? toId(input.parentId) : null;
}

/**
 * The order id when the document is the quote acceptance (QuoteActions: orderSetStatus with
 * exactly `{ orderId, status: 'NEW' }`), else null. The route still checks that the verified
 * viewer owns that order and that it is a quotation.
 */
export function quoteAcceptOrderId(single: SingleField | null, variables: unknown): number | null {
  if (!single || single.operation !== 'mutation' || single.field.name.value !== 'orderSetStatus') return null;
  const input = inputArgument(single, variables);
  if (!input || input.status !== 'NEW') return null;
  if (Object.keys(input).some((k) => k !== 'orderId' && k !== 'status')) return null;
  return toId(input.orderId);
}

/**
 * Whether `quoteOwnerResponse` (the order-editor key's answer to ORDER_OWNER_QUERY for the
 * order being accepted) shows a quotation the verified viewer placed. Anything else, an
 * error or a missing order included, is no.
 */
export function isOwnQuotation(quoteOwnerResponse: unknown, viewer: { userId: number } | null): boolean {
  if (!viewer) return false;
  const order = (quoteOwnerResponse as { data?: { order?: { status?: unknown; userId?: unknown } | null } | null } | null)
    ?.data?.order;
  return order?.status === 'QUOTATION' && order.userId === viewer.userId;
}

/** Who placed an order and its status, read with the order-editor key (quote acceptance, order reads). */
export const ORDER_OWNER_QUERY = 'query orderOwner($orderId: Int) { order(orderId: $orderId) { status userId companyId total { net } } }';

/** Over unless `total` is a number at most `limit`: a missing, null or non-finite total is over. */
function aboveLimit(total: unknown, limit: number): boolean {
  return !(typeof total === 'number' && total <= limit);
}

/**
 * Whether an order (ORDER_OWNER_QUERY answer: a quote being accepted, or an order just placed) is above
 * the viewer's PURCHASER limit for its company (total incl. VAT). Like cartOverLimit, an order without a
 * company counts for the contact's default company, and a missing total is over.
 */
export function quoteOverLimit(
  quoteOwnerResponse: unknown,
  viewer: PurchaserViewer | null,
): boolean {
  const order = (quoteOwnerResponse as { data?: { order?: { companyId?: unknown; total?: { net?: unknown } | null } | null } | null } | null)
    ?.data?.order;
  const companyId = toId(order?.companyId) ?? viewer?.companyId;
  const entry = viewer?.purchaserLimits?.find((p) => p.companyId === companyId);
  return !!entry && aboveLimit(order?.total?.net, entry.limit);
}

/** What purchaseLimitCheck decided. 'mark' and 'recheck' let the request through (see there). */
export type LimitResult = 'ok' | 'mark' | 'recheck' | 'refuse-order' | 'refuse-quote' | 'refuse-unchecked';

/** The refusal message per refusing LimitResult. */
export const LIMIT_REFUSALS: Readonly<Partial<Record<LimitResult, string>>> = {
  'refuse-order': 'Your authorization limit is too low to place this order. Request a quote instead.',
  'refuse-quote': 'Your authorization limit is too low to place this quote as an order',
  'refuse-unchecked': 'This order could not be checked against your authorization limit. Sign in again and retry.',
};

// Last-order flags: processed above the purchaser's limit (l), or its total could not be read back
// after processing (u). Either way the order may only stay a quote request, and is never paid.
export const OVER_LIMIT_FLAG = 'l';
export const UNCHECKED_FLAG = 'u';

/** What the limit check needs of a cart, read with the request's own key and Bearer. */
export const CART_LIMIT_QUERY =
  'query cartLimit($id: String!) { cart(id: $id) { contactId companyId purchaseAuthorizationRequired total { totalNet } } }';

/**
 * False when a document processes a cart other than as its one cartProcess mutation field, which the
 * limit check reads. cartValidateAndProcess places an order just the same; the shop never sends it.
 */
export function cartProcessAlone(single: SingleField | null, fields: ReadonlySet<string>): boolean {
  if (fields.has('cartValidateAndProcess')) return false;
  if (!fields.has('cartProcess')) return true;
  return single?.operation === 'mutation' && single.field.name.value === 'cartProcess';
}

/**
 * Every mutation that creates or changes an order, a tender (the API's other way to build and process
 * an order) or the order statuses, except the checkout's own orderSetStatus: the shop sends none of
 * them, so the proxy refuses them whatever the key would allow. (Unique field names in the schema;
 * orderlist* are product lists, not orders.)
 */
export const REFUSED_ORDER_MUTATIONS: readonly string[] = [
  'orderCreate',
  'orderUpdate',
  'orderDelete',
  'orderItemCreate',
  'orderItemUpdate',
  'orderItemDelete',
  'orderAddressUpdate',
  'orderUpdateAddress',
  'orderRevisionRestore',
  'orderRevisionsInvalidate',
  'orderSendConfirmationEmail',
  'orderStatusCreate',
  'orderStatusUpdate',
  'orderStatusDelete',
  'orderStatusSetCreate',
  'orderStatusSetUpdate',
  'orderStatusSetAddOrderStatuses',
  'orderStatusSetRemoveOrderStatuses',
  'orderStatusSetDelete',
  'tenderStart',
  'tenderUpdateAddress',
  'tenderAddItems',
  'tenderUpdateItem',
  'tenderDeleteItem',
  'tenderDeleteBonusItem',
  'tenderUpdateInvoiceUser',
  'tenderUpdate',
  'tenderUpdateDiscount',
  'tenderUpdatePostage',
  'tenderUpdatePayment',
  'tenderApplyIncentives',
  'tenderProcess',
  'tenderDelete',
];

// sha256 of print(parse(document)) of the installed SDK's cartProcess document (react-ui placeOrder);
// sdkDocuments.test.ts checks it. A purchaser's order is read back after processing by the
// cartOrderId this document selects; any other document could hide it (@skip, an alias, or a
// non-null sub-field error that nulls the whole answer).
export const SDK_CART_PROCESS_HASH = 'a4310702f877d5fef3897548a8d6d9a0e2d6bd11070f0677fe4db64e4345f207';

/** Whether the document is exactly the SDK's own cartProcess document. */
export function isSdkCartProcess(doc: DocumentNode): boolean {
  return documentHash(doc) === SDK_CART_PROCESS_HASH;
}

export interface PurchaserViewer {
  type: string;
  userId: number;
  companyId?: number | null;
  companyIds?: number[];
  managerCompanyIds?: number[];
  purchaserLimits?: { companyId: number; limit: number }[];
}

/** Whether a cart (CART_LIMIT_QUERY answer) is above the viewer's PURCHASER limit; an unreadable cart is. */
export function cartOverLimit(cartResponse: unknown, viewer: PurchaserViewer | null): boolean {
  const limits = viewer?.type === 'Contact' ? viewer.purchaserLimits : undefined;
  if (!limits?.length) return false;
  const cart = (cartResponse as { data?: { cart?: Record<string, unknown> | null } | null } | null)?.data?.cart;
  if (!cart) return true;
  if (cart.purchaseAuthorizationRequired === false) return false;
  const companyId = toId(cart.companyId) ?? viewer?.companyId;
  const entry = limits.find((p) => p.companyId === companyId);
  return !!entry && aboveLimit((cart.total as { totalNet?: unknown } | null)?.totalNet, entry.limit);
}

/**
 * Whether the verified viewer may process this cart: anyone a guest's or customer's cart; a contact's
 * cart only that contact (in any of its companies: upstream scopes the cart to it, and the viewer's
 * company list can come back short); a company's cart without a contact only a contact of that
 * company. Without that session the check would have no limits to apply.
 */
function mayProcessCart(cart: Record<string, unknown>, viewer: PurchaserViewer | null): boolean {
  const owner = toId(cart.contactId);
  const company = toId(cart.companyId);
  if (!owner && !company) return true;
  if (viewer?.type !== 'Contact') return false;
  if (owner) return viewer.userId === owner;
  return (
    viewer.companyId === company ||
    !!viewer.companyIds?.includes(company!) ||
    !!viewer.managerCompanyIds?.includes(company!) ||
    !!viewer.purchaserLimits?.some((p) => p.companyId === company)
  );
}

export interface LimitContext {
  // The verified viewer, asked of upstream (not cached); null without a session. Throws when the
  // lookup fails, and the check then refuses: an unknown viewer may be a purchaser.
  viewer: () => Promise<PurchaserViewer | null>;
  lastOrder: LastOrder | null;
  // CART_LIMIT_QUERY answer with the request's key and Bearer; may throw.
  readCart: (cartId: string) => Promise<unknown>;
  // CART_LIMIT_QUERY answer with the order-editor key, when the read above fails; may throw.
  readCartAsEditor: (cartId: string) => Promise<unknown>;
  // The document is the SDK's own cartProcess (SDK_CART_PROCESS_HASH).
  sdkCartProcess: boolean;
  // ORDER_OWNER_QUERY answer; may throw.
  readOrder: (orderId: number) => Promise<unknown>;
}

const isPurchaser = (viewer: PurchaserViewer | null): viewer is PurchaserViewer =>
  viewer?.type === 'Contact' && !!viewer.purchaserLimits?.length;

/**
 * A checkout against the purchaser's authorization limit. Refuses ('refuse-…', see LIMIT_REFUSALS) an
 * order or a quote acceptance above it, and anything it can't check: a contact's unreadable cart or
 * quote, a failed viewer lookup, or a contact's or company's cart sent by anyone but that contact. When
 * a guest or customer can't read the cart, the order-editor key tells whose it is: no contact and no
 * company, it goes on (no limit, and upstream answers for the cart). Above the limit a quote request
 * passes as 'mark' (its order may then only be set to REQUEST); any other purchaser's cartProcess as
 * 'recheck', and only as the SDK's own document: the cart can still grow before upstream processes it,
 * so the placed order is read back by the cartOrderId in its answer (recheckPlacedOrder). Everything
 * else is 'ok'.
 */
export async function purchaseLimitCheck(
  single: SingleField | null,
  variables: unknown,
  ctx: LimitContext,
): Promise<LimitResult> {
  if (!single || single.operation !== 'mutation') return 'ok';
  const name = single.field.name.value;
  if (name === 'cartProcess') {
    const cartId = resolveArgument(single, 'id', variables);
    if (typeof cartId !== 'string') return 'refuse-unchecked';
    const cartResponse = await ctx.readCart(cartId).catch(() => null);
    const cart = (cartResponse as { data?: { cart?: Record<string, unknown> | null } | null } | null)?.data?.cart;
    let viewer: PurchaserViewer | null;
    try {
      viewer = await ctx.viewer();
    } catch {
      return 'refuse-unchecked';
    }
    if (!cart) {
      if (viewer?.type === 'Contact') return 'refuse-unchecked';
      const owned = (await ctx.readCartAsEditor(cartId).catch(() => null)) as { data?: { cart?: Record<string, unknown> | null } | null } | null;
      const ownedCart = owned?.data?.cart;
      return ownedCart && !toId(ownedCart.contactId) && !toId(ownedCart.companyId) ? 'ok' : 'refuse-unchecked';
    }
    if (!mayProcessCart(cart, viewer)) return 'refuse-unchecked';
    if (!isPurchaser(viewer)) return 'ok';
    if (cartOverLimit(cartResponse, viewer)) {
      return inputArgument(single, variables)?.orderStatus === 'REQUEST' ? 'mark' : 'refuse-order';
    }
    return ctx.sdkCartProcess ? 'recheck' : 'refuse-unchecked';
  }
  if (name !== 'orderSetStatus') return 'ok';
  const input = inputArgument(single, variables);
  const orderId = input ? toId(input.orderId) : null;
  if (!input || !orderId || input.status === 'REQUEST') return 'ok';
  // Bound to the order, not the session: whoever sends it.
  if (ctx.lastOrder?.orderId === orderId) {
    if (ctx.lastOrder.used.includes(OVER_LIMIT_FLAG)) return 'refuse-order';
    if (ctx.lastOrder.used.includes(UNCHECKED_FLAG)) return 'refuse-unchecked';
  }
  if (quoteAcceptOrderId(single, variables) !== orderId) return 'ok';
  let viewer: PurchaserViewer | null;
  try {
    viewer = await ctx.viewer();
  } catch {
    return 'refuse-unchecked';
  }
  if (!isPurchaser(viewer)) return 'ok';
  const owner = await ctx.readOrder(orderId).catch(() => null);
  if (!(owner as { data?: { order?: unknown } | null } | null)?.data?.order) return 'refuse-unchecked';
  return quoteOverLimit(owner, viewer) ? 'refuse-quote' : 'ok';
}

/**
 * Whether the document is a checkout step purchaseLimitCheck reads (cartProcess, orderSetStatus). Such
 * a step is never resent with a token refreshed after a 401: the check ran with the old one, maybe as
 * a guest; the client resends it through the check.
 */
export function isLimitChecked(single: SingleField | null): boolean {
  return single?.operation === 'mutation' && ['cartProcess', 'orderSetStatus'].includes(single.field.name.value);
}

/** orderSetStatus to REQUEST, sent by the proxy itself with the order-editor key (recheckPlacedOrder). */
export const ORDER_REQUEST_MUTATION =
  'mutation orderToRequest($input: OrderSetStatusInput!) { orderSetStatus(input: $input) { id } }';

// ponytail: five cents of rounding between an approved cart's total and its order's; widen it if
// upstream's recalculation is ever shown to move more.
const ROUNDING = 0.05;

/**
 * After a cartProcess the limit check passed as 'recheck': the order upstream placed, read with the
 * order-editor key (twice if the first read fails), as the cart may have grown between the check's
 * read and the processing. Allowed up to the limit; for a cart the API approved above the limit
 * (`checkedCart`, CART_LIMIT_QUERY answer, purchaseAuthorizationRequired false), in the same company,
 * up to that cart's own total plus ROUNDING. Above that, or unreadable, the order is set to REQUEST
 * (`setRequest`) and the flag for its last-order cookie is returned (OVER_LIMIT_FLAG, or
 * UNCHECKED_FLAG when it couldn't be read); '' when it is within.
 */
export async function recheckPlacedOrder(
  orderId: number,
  viewer: PurchaserViewer | null,
  checkedCart: unknown,
  readOrder: (orderId: number) => Promise<unknown>,
  setRequest: (orderId: number) => Promise<void>,
): Promise<string> {
  const read = () =>
    readOrder(orderId).then(
      (r) => (r as { data?: { order?: { companyId?: unknown; total?: { net?: unknown } | null } | null } | null } | null)?.data?.order ?? null,
      () => null,
    );
  const order = (await read()) ?? (await read());
  let flag = '';
  if (!order) flag = UNCHECKED_FLAG;
  else {
    const companyId = toId(order.companyId) ?? viewer?.companyId;
    const entry = viewer?.purchaserLimits?.find((p) => p.companyId === companyId);
    const cart = (checkedCart as {
      data?: { cart?: { companyId?: unknown; purchaseAuthorizationRequired?: unknown; total?: { totalNet?: unknown } | null } | null } | null;
    } | null)?.data?.cart;
    const cartTotal = cart?.total?.totalNet;
    const approved =
      !!entry &&
      cart?.purchaseAuthorizationRequired === false &&
      typeof cartTotal === 'number' &&
      cartTotal > entry.limit &&
      (toId(cart.companyId) ?? viewer?.companyId) === companyId;
    if (entry && aboveLimit(order.total?.net, approved ? (cartTotal as number) + ROUNDING : entry.limit)) flag = OVER_LIMIT_FLAG;
  }
  if (flag) await setRequest(orderId);
  return flag;
}

/** The new order id when the document is a cartProcess mutation, else null. */
export function placedOrderId(single: SingleField | null, response: unknown): number | null {
  if (!single || single.operation !== 'mutation' || single.field.name.value !== 'cartProcess') return null;
  const key = single.field.alias?.value ?? 'cartProcess';
  const data = (response as { data?: Record<string, { cartOrderId?: unknown } | null> } | null)?.data;
  const id = data?.[key]?.cartOrderId;
  return typeof id === 'number' && Number.isInteger(id) && id > 0 ? id : null;
}

/** Cookie value for the last order and the flags already used; null when no signing key is configured. */
export function signLastOrder(orderId: number, used = '', opts?: SignOptions): string | null {
  return signCookieValue(LAST_ORDER_PURPOSE, used ? `${orderId}.${used}` : String(orderId), LAST_ORDER_MAX_AGE, opts);
}

/** The order id and the flags already used when the cookie verifies, else null. */
export function verifyLastOrderState(value: string | undefined | null, opts?: SignOptions): LastOrder | null {
  const match = /^(\d{1,15})(?:\.([sqclu]{1,5}))?$/.exec(verifyCookieValue(LAST_ORDER_PURPOSE, value, opts) ?? '');
  return match ? { orderId: Number(match[1]), used: match[2] ?? '' } : null;
}

/**
 * Server-side record of the elevated mutations run per order. The cookie's flags alone can be
 * undone by replaying an older cookie; this can't. A flag is reserved before the upstream call
 * (so parallel replays can't both pass) and released when the call fails.
 * ponytail: per instance, kept as long as the cookie lives; behind N instances use a shared store.
 */
export function createSpentLog({ ttlMs = LAST_ORDER_MAX_AGE * 1000, maxEntries = 10_000, now = Date.now } = {}) {
  const entries = new Map<number, { flags: string; at: number }>();
  const flags = (orderId: number): string => {
    const entry = entries.get(orderId);
    return !entry || now() - entry.at > ttlMs ? '' : entry.flags;
  };
  const set = (orderId: number, value: string) => {
    entries.delete(orderId);
    if (entries.size >= maxEntries) entries.delete(entries.keys().next().value as number);
    entries.set(orderId, { flags: value, at: now() });
  };
  return {
    flags,
    add(orderId: number, flag: string): void {
      const current = flags(orderId);
      set(orderId, current.includes(flag) ? current : current + flag);
    },
    /**
     * Spend `flag` unless it is spent already, in one synchronous step: false when
     * another request got there first. Call it after the request's last await,
     * right before the upstream call, so parallel requests can't all pass.
     */
    reserve(orderId: number, flag: string): boolean {
      const current = flags(orderId);
      if (current.includes(flag)) return false;
      set(orderId, current + flag);
      return true;
    },
    remove(orderId: number, flag: string): void {
      set(orderId, flags(orderId).replace(flag, ''));
    },
  };
}

/**
 * Run the upstream call for a checkout flag reserve() just spent, and release the flag when the
 * call throws (network error, unreadable body) or `failed(result)`: the mutation didn't run, so
 * the shopper can retry it. Without a reservation it only runs `call`.
 */
export async function settleReserved<T>(
  log: Pick<ReturnType<typeof createSpentLog>, 'remove'>,
  reserved: { orderId: number; flag: string } | null,
  call: () => Promise<T>,
  failed: (result: T) => boolean,
): Promise<T> {
  let result: T;
  try {
    result = await call();
  } catch (e) {
    if (reserved) log.remove(reserved.orderId, reserved.flag);
    throw e;
  }
  if (reserved && failed(result)) log.remove(reserved.orderId, reserved.flag);
  return result;
}

/** How long an order stays held: well past its last-order cookie (an hour), long enough to be paid or not. */
export const HELD_ORDER_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** A held-orders record: kept HELD_ORDER_TTL_MS, size-capped (the oldest written goes first). */
export function createHeldOrders(opts: { maxEntries?: number; now?: () => number } = {}) {
  return createSpentLog({ ttlMs: HELD_ORDER_TTL_MS, maxEntries: 10_000, ...opts });
}

/**
 * Orders this process placed above a purchaser's limit (OVER_LIMIT_FLAG / UNCHECKED_FLAG). The
 * authority on a hold: the last-order cookie's flag only mirrors it, and the next order's cookie
 * replaces that. The checkout's status change and the payment routes check it. On globalThis so every
 * route module shares the one record.
 * ponytail: per process, like the spent log, and gone on a restart; behind N instances use a shared store.
 */
export const heldOrders: ReturnType<typeof createSpentLog> = ((
  globalThis as { __propellerHeldOrders?: ReturnType<typeof createSpentLog> }
).__propellerHeldOrders ??= createHeldOrders());

/**
 * The hold of an order cartProcess just placed, recorded in `held`; returns the flag for its last-order
 * cookie. A quote request above the limit ('mark') is held at once. For 'recheck' a provisional
 * UNCHECKED_FLAG goes in before anything is awaited, so no payment can start in the meantime, and is
 * replaced by what `recheck` finds ('' lifts it). Anything else is not held.
 */
export async function holdPlacedOrder(
  held: Pick<ReturnType<typeof createSpentLog>, 'add' | 'remove'>,
  orderId: number,
  limitCheck: LimitResult,
  recheck: () => Promise<string>,
): Promise<string> {
  if (limitCheck === 'mark') {
    held.add(orderId, OVER_LIMIT_FLAG);
    return OVER_LIMIT_FLAG;
  }
  if (limitCheck !== 'recheck') return '';
  held.add(orderId, UNCHECKED_FLAG);
  const flag = await recheck();
  if (flag !== UNCHECKED_FLAG) {
    held.remove(orderId, UNCHECKED_FLAG);
    if (flag) held.add(orderId, flag);
  }
  return flag;
}

/** Whether no payment may start for `orderId`: flagged over the limit in the last-order cookie or in `held`. */
export function heldForLimit(
  orderId: number,
  lastOrderCookie: string | undefined,
  held: Pick<ReturnType<typeof createSpentLog>, 'flags'> = heldOrders,
  opts?: SignOptions,
): boolean {
  const state = verifyLastOrderState(lastOrderCookie, opts);
  const flags = (state?.orderId === orderId ? state.used : '') + held.flags(orderId);
  return flags.includes(OVER_LIMIT_FLAG) || flags.includes(UNCHECKED_FLAG);
}
