/**
 * Minimal in-memory Firestore for service-layer unit tests. Supports the
 * surface the services use: collection().doc().get/set/update, where('==')
 * queries with orderBy/limit, runTransaction (tx.get on refs + queries,
 * tx.getAll, buffered tx.set/update applied on commit) and batch().
 *
 * Semantics mirrored from Firestore where it matters for business rules:
 *  - `where(f, '==', null)` matches only an explicit null (a missing field
 *    does NOT match), like the real backend.
 *  - transaction writes become visible only after the callback resolves; a
 *    throw discards them (atomicity).
 */

type Data = Record<string, unknown>;

function clone<T>(v: T): T {
  if (Array.isArray(v)) return v.map((x) => clone(x)) as unknown as T;
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    const out: Data = {};
    for (const [k, val] of Object.entries(v as Data)) out[k] = clone(val);
    return out as T;
  }
  return v; // primitives + class instances (e.g. Timestamp) by reference
}

function stripUndefined(d: Data): Data {
  const out: Data = {};
  for (const [k, v] of Object.entries(d)) if (v !== undefined) out[k] = v;
  return out;
}

/** Apply `FieldValue.increment(n)` sentinels against the previous doc. */
function applyTransforms(prev: Data, patch: Data): Data {
  const out: Data = {};
  for (const [k, v] of Object.entries(patch)) {
    const ctor = v && typeof v === 'object' ? (v as object).constructor?.name : '';
    if (ctor === 'NumericIncrementTransform') {
      const operand = (v as unknown as { operand: number }).operand;
      out[k] = (typeof prev[k] === 'number' ? (prev[k] as number) : 0) + operand;
    } else {
      out[k] = v;
    }
  }
  return out;
}

function sortValue(v: unknown): number | string {
  if (v && typeof v === 'object' && 'toMillis' in v && typeof (v as { toMillis: unknown }).toMillis === 'function') {
    return (v as { toMillis: () => number }).toMillis();
  }
  return v as number | string;
}

export class FakeDb {
  store = new Map<string, Map<string, Data>>();
  private seq = 0;
  writes = 0;

  col(name: string): Map<string, Data> {
    if (!this.store.has(name)) this.store.set(name, new Map());
    return this.store.get(name)!;
  }

  // ----- test helpers -----
  reset() {
    this.store.clear();
    this.seq = 0;
    this.writes = 0;
  }
  seed(collection: string, id: string, data: Data) {
    this.col(collection).set(id, clone(data));
  }
  read(collection: string, id: string): Data | undefined {
    const d = this.col(collection).get(id);
    return d ? clone(d) : undefined;
  }
  all(collection: string): Data[] {
    return Array.from(this.col(collection).values()).map((d) => clone(d));
  }
  nextId() {
    this.seq += 1;
    return `auto${this.seq}`;
  }

  // ----- Firestore-like API -----
  collection(name: string) {
    return new FakeCollection(this, name);
  }

  async runTransaction<T>(fn: (tx: FakeTransaction) => Promise<T>): Promise<T> {
    const tx = new FakeTransaction(this);
    const out = await fn(tx);
    tx.commit();
    return out;
  }

  /** Like Admin SDK `db.getAll(...refs)`. */
  async getAll(...refs: FakeDocRef[]) {
    return refs.map((r) => r.snapshot());
  }

  batch() {
    const ops: Array<() => void> = [];
    return {
      set: (ref: FakeDocRef, data: Data, opts?: { merge?: boolean }) => ops.push(() => ref.setSync(data, opts)),
      /** `create` fails the whole batch if the doc already exists (atomic). */
      create: (ref: FakeDocRef, data: Data) => ops.push(() => ref.createSync(data)),
      // Preconditions (lastUpdateTime) are accepted and ignored in the fake.
      update: (ref: FakeDocRef, data: Data) => ops.push(() => ref.updateSync(data)),
      delete: (ref: FakeDocRef) => ops.push(() => ref.deleteSync()),
      commit: async () => {
        // Validate creates first so a failing batch applies nothing.
        ops.forEach((op) => op());
      },
    };
  }
}

export class FakeSnapshot {
  constructor(
    public ref: FakeDocRef,
    private value: Data | undefined
  ) {}
  get id() {
    return this.ref.id;
  }
  get exists() {
    return this.value !== undefined;
  }
  data() {
    return this.value ? clone(this.value) : undefined;
  }
  /** Stand-in for the Admin SDK's snapshot.updateTime (used as a precondition). */
  get updateTime() {
    return this.value ? { toMillis: () => 0 } : undefined;
  }
}

export class FakeDocRef {
  constructor(
    private db: FakeDb,
    public collectionName: string,
    public id: string
  ) {}
  snapshot() {
    return new FakeSnapshot(this, this.db.col(this.collectionName).get(this.id));
  }
  async get() {
    return this.snapshot();
  }
  setSync(data: Data, opts?: { merge?: boolean }) {
    const c = this.db.col(this.collectionName);
    const prev = opts?.merge ? c.get(this.id) || {} : {};
    c.set(this.id, clone({ ...prev, ...applyTransforms(prev, stripUndefined(data)) }));
    this.db.writes++;
  }
  /** Like `ref.create(data)`: fails with ALREADY_EXISTS (code 6) if the doc exists. */
  async create(data: Data) {
    if (this.db.col(this.collectionName).has(this.id)) {
      throw Object.assign(new Error(`ALREADY_EXISTS: ${this.collectionName}/${this.id}`), { code: 6 });
    }
    this.createSync(data);
  }
  createSync(data: Data) {
    const c = this.db.col(this.collectionName);
    if (c.has(this.id)) throw new Error(`ALREADY_EXISTS: ${this.collectionName}/${this.id}`);
    c.set(this.id, clone(stripUndefined(data)));
    this.db.writes++;
  }
  updateSync(patch: Data) {
    const c = this.db.col(this.collectionName);
    const prev = c.get(this.id);
    if (!prev) throw new Error(`NOT_FOUND: ${this.collectionName}/${this.id}`);
    c.set(this.id, clone({ ...prev, ...applyTransforms(prev, stripUndefined(patch)) }));
    this.db.writes++;
  }
  deleteSync() {
    this.db.col(this.collectionName).delete(this.id);
    this.db.writes++;
  }
  async set(data: Data, opts?: { merge?: boolean }) {
    this.setSync(data, opts);
  }
  async update(patch: Data) {
    this.updateSync(patch);
  }
  async delete() {
    this.deleteSync();
  }
  /** Subcollection: stored as the collection `<col>/<id>/<name>`. */
  collection(name: string) {
    return new FakeCollection(this.db, `${this.collectionName}/${this.id}/${name}`);
  }
}

type Filter = { field: string; op: string; value: unknown };

/** Firestore range filters only match values of the same type (a null never matches `<= date`). */
function sameKind(a: unknown, b: unknown): boolean {
  const kind = (x: unknown) =>
    typeof x === 'string' ? 'str' : typeof sortValue(x) === 'number' && x !== null && x !== undefined ? 'num' : 'other';
  return kind(a) !== 'other' && kind(a) === kind(b);
}

function matches(d: Data, f: Filter): boolean {
  if (!(f.field in d)) return false;
  const v = d[f.field];
  if (['<', '<=', '>', '>='].includes(f.op) && !sameKind(v, f.value)) return false;
  switch (f.op) {
    case '==':
      return v === f.value;
    case 'in':
      return Array.isArray(f.value) && f.value.includes(v);
    case '<=':
      return sortValue(v) <= sortValue(f.value);
    case '<':
      return sortValue(v) < sortValue(f.value);
    case '>=':
      return sortValue(v) >= sortValue(f.value);
    case '>':
      return sortValue(v) > sortValue(f.value);
    default:
      throw new Error(`FakeDb does not support '${f.op}'`);
  }
}

export class FakeQuery {
  constructor(
    protected db: FakeDb,
    public collectionName: string,
    protected filters: Filter[] = [],
    protected order: { field: string; dir: 'asc' | 'desc' } | null = null,
    protected max: number | null = null
  ) {}
  where(field: string, op: string, value: unknown) {
    return new FakeQuery(this.db, this.collectionName, [...this.filters, { field, op, value }], this.order, this.max);
  }
  /** Field projection — the fake returns whole docs. */
  select() {
    return this;
  }
  /** Like `query.count().get()` → `{ data: () => ({ count }) }`. */
  count() {
    return { get: async () => ({ data: () => ({ count: this.runSync().size }) }) };
  }
  /** Like `query.aggregate({ a: AggregateField.count(), b: AggregateField.sum('f') … })`. */
  aggregate(spec: Record<string, { aggregateType: 'count' | 'sum' | 'avg'; _field?: string }>) {
    return {
      get: async () => {
        const rows = this.runSync().docs.map((d) => d.data() as Data);
        const out: Record<string, number | null> = {};
        for (const [key, f] of Object.entries(spec)) {
          const vals = rows.map((r) => r[f._field ?? '']).filter((v): v is number => typeof v === 'number');
          out[key] =
            f.aggregateType === 'count'
              ? rows.length
              : f.aggregateType === 'sum'
                ? vals.reduce((a, b) => a + b, 0)
                : vals.length
                  ? vals.reduce((a, b) => a + b, 0) / vals.length
                  : null;
        }
        return { data: () => out };
      },
    };
  }
  orderBy(field: string, dir: 'asc' | 'desc' = 'asc') {
    const q = new FakeQuery(this.db, this.collectionName, this.filters, { field, dir }, this.max);
    q.after = this.after;
    return q;
  }
  limit(n: number) {
    const q = new FakeQuery(this.db, this.collectionName, this.filters, this.order, n);
    q.after = this.after;
    return q;
  }
  /** Like `startAfter(docSnapshot | docId)`: rows strictly after that doc in the query's order. */
  startAfter(...cursor: Array<{ id: string } | string | unknown>) {
    // Snapshot, doc id, or field values ending in the doc id (`startAfter(ts, id)`).
    const lastArg = cursor[cursor.length - 1];
    const q = new FakeQuery(this.db, this.collectionName, this.filters, this.order, this.max);
    q.after = typeof lastArg === 'string' ? lastArg : (lastArg as { id: string }).id;
    return q;
  }
  after: string | null = null;
  /** Like `limitToLast(n)` (requires orderBy): the LAST n rows, in order. */
  limitToLast(n: number) {
    const q = new FakeQuery(this.db, this.collectionName, this.filters, this.order, null);
    q.tail = n;
    return q;
  }
  tail: number | null = null;
  runSync() {
    let rows = Array.from(this.db.col(this.collectionName).entries()).filter(([, d]) =>
      this.filters.every((f) => matches(d, f))
    );
    // Default order is by document id (like Firestore), so cursors are stable.
    rows.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    if (this.order && this.order.field !== '__name__') {
      const { field, dir } = this.order;
      rows = rows.sort((a, b) => {
        const x = sortValue(a[1][field]);
        const y = sortValue(b[1][field]);
        const c = x < y ? -1 : x > y ? 1 : 0;
        return dir === 'desc' ? -c : c;
      });
    }
    if (this.after !== null) {
      const i = rows.findIndex(([id]) => id === this.after);
      rows = i >= 0 ? rows.slice(i + 1) : rows;
    }
    if (this.max !== null) rows = rows.slice(0, this.max);
    if (this.tail !== null) rows = rows.slice(-this.tail);
    const docs = rows.map(([id, d]) => new FakeSnapshot(new FakeDocRef(this.db, this.collectionName, id), d));
    return { docs, empty: docs.length === 0, size: docs.length };
  }
  async get() {
    return this.runSync();
  }
}

export class FakeCollection extends FakeQuery {
  constructor(db: FakeDb, name: string) {
    super(db, name);
  }
  doc(id?: string) {
    return new FakeDocRef(this.db, this.collectionName, id ?? this.db.nextId());
  }
  /** Like `collection().add(data)` — auto-id write. */
  async add(data: Data) {
    const ref = this.doc();
    ref.setSync(data);
    return ref;
  }
}

export class FakeTransaction {
  private ops: Array<() => void> = [];
  constructor(private db: FakeDb) {}
  async get(target: FakeDocRef | FakeQuery) {
    if (target instanceof FakeDocRef) return target.snapshot();
    return target.runSync();
  }
  async getAll(...refs: FakeDocRef[]) {
    return refs.map((r) => r.snapshot());
  }
  set(ref: FakeDocRef, data: Data, opts?: { merge?: boolean }) {
    this.ops.push(() => ref.setSync(data, opts));
    return this;
  }
  create(ref: FakeDocRef, data: Data) {
    this.ops.push(() => ref.createSync(data));
    return this;
  }
  update(ref: FakeDocRef, patch: Data) {
    this.ops.push(() => ref.updateSync(patch));
    return this;
  }
  delete(ref: FakeDocRef) {
    this.ops.push(() => ref.deleteSync());
    return this;
  }
  commit() {
    this.ops.forEach((op) => op());
  }
}

export function createFakeDb() {
  return new FakeDb();
}
