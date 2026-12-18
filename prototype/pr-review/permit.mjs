const fixed = {
  repo: 'fixture/checkout',
  number: 1,
  baseBranch: 'main',
  headBranch: 'trial',
  issue: 'F1',
  path: 'content/checkout.json',
  check: 'checkout-contract',
  implementer: 'fixture-editor',
  reviewer: 'fixture-reviewer',
  edits: 1,
  updates: 1,
  rechecks: 1,
};
const keys = [...Object.keys(fixed), 'reviewId', 'base', 'head', 'expires'];
const hash = (value) =>
  typeof value === 'string' && /^[0-9a-f]{40}$/.test(value) && !/^0+$/.test(value);
function wellFormed(scope) {
  return (
    scope !== null &&
    typeof scope === 'object' &&
    !Array.isArray(scope) &&
    Reflect.ownKeys(scope).length === keys.length &&
    keys.every((key) => Object.hasOwn(scope, key)) &&
    Object.entries(fixed).every(([key, value]) => scope[key] === value) &&
    typeof scope.reviewId === 'string' &&
    /^[0-9a-f]{32}$/.test(scope.reviewId) &&
    hash(scope.base) &&
    hash(scope.head) &&
    scope.base !== scope.head &&
    Number.isSafeInteger(scope.expires)
  );
}
function current(scope) {
  const now = Date.now();
  return wellFormed(scope) && scope.expires > now && scope.expires <= now + 15 * 60 * 1000;
}
function matches(a, b) {
  return current(a) && current(b) && keys.every((key) => a[key] === b[key]);
}
export function offer(store, assignment) {
  if (!current(assignment)) throw Error('Invalid scope');
  const record = store.create({ scope: { ...assignment } });
  return { ...record, confirmation: `repair ${record.id}` };
}
export function claim(store, id, confirmation, currentScope) {
  const held = store.update(id, 'requested', { status: 'claimed' });
  if (
    typeof confirmation !== 'string' ||
    confirmation !== `repair ${id}` ||
    !matches(held.scope, currentScope)
  ) {
    store.update(id, 'claimed', { status: 'rejected' });
    throw Error('Invalid permission claim');
  }
  return store.update(id, 'claimed', { status: 'spent' });
}
export function valid(store, id, currentScope) {
  try {
    const record = store.get(id);
    return record.status === 'spent' && matches(record.scope, currentScope);
  } catch {
    return false;
  }
}
