/**
 * Runtime half of server/hot-swap.js (dev only; production builds never import it).
 *
 * Each instrumented module calls swap() at the end of every evaluation. The first
 * evaluation records the module's values; a hot update evaluates a new copy of
 * the module and swap() folds it into the running program:
 *
 *   classes    new methods/getters are copied onto the live prototype, so every
 *              existing instance runs the new code with its state intact. If the
 *              constructor, fields or base class changed, instances of classes that
 *              opt in with `hotRestore(previous)` are rebuilt (construct the new one,
 *              hotRestore takes over and disposes the old one, references are
 *              re-pointed); anything else falls back to a reload.
 *   functions  re-bound in every copy of the module, so all importers call the new one.
 *   data       plain objects/arrays are merged in place: edited source values win,
 *              values changed at runtime (tuning, uniforms) are kept.
 *   instances  module singletons (the S22 feed) are never replaced.
 *
 * State lives on globalThis so it survives even an edit to this file.
 */
const state = (globalThis.__hotSwap ??= { args: new WeakMap(), modules: new Set(), log: [], update: null });

export function track(instance, args) {
  state.args.set(instance, Array.from(args));
}

export function accepted(hot) {
  const mod = hot.data.hotSwap;
  if (mod?.invalidate) {
    mod.invalidate = false;
    hot.invalidate('default export changed');
  }
}

export function swap(hot, values, set, shapes, defaultExpression) {
  const mod = hot.data.hotSwap;
  if (!mod) {
    hot.data.hotSwap = { values: { ...values }, sigs: signatures(values, shapes), shapes: { ...shapes }, lineage: {}, setters: [set] };
    state.modules.add(hot.data.hotSwap);
    listen(hot);
    return;
  }
  listen(hot);
  const started = performance.now();
  mod.setters.push(set);
  const setAll = (name, value) => { for (const s of mod.setters) s(name, value); };
  const problems = [];
  const notes = [];

  for (const [name, shape] of Object.entries(shapes)) {
    const next = values[name];
    const canon = mod.values[name];
    if (!canon) {
      mod.values[name] = next;
      mod.shapes[name] = shape;
      continue;
    }
    const lineage = (mod.lineage[name] ??= [canon]);
    for (const old of lineage) patchClass(old, next);
    if (mod.shapes[name] === shape) {
      set(name, canon);
      continue;
    }
    const rebuilt = rebuild(lineage, next, name);
    if (typeof rebuilt === 'string') {
      problems.push(rebuilt);
      continue;
    }
    notes.push(`${name}: rebuilt ${rebuilt}`);
    lineage.push(next);
    mod.values[name] = next;
    mod.shapes[name] = shape;
    setAll(name, next);
  }

  for (const [name, value] of Object.entries(values)) {
    if (name in shapes) continue;
    const old = mod.values[name];
    const before = mod.sigs[name];
    const after = signature(value);
    mod.sigs[name] = after;
    if (!(name in mod.values)) mod.values[name] = value;
    else if (typeof value === 'function') {
      mod.values[name] = value;
      setAll(name, value);
    } else if (isObject(old) && (same(before, after) || !isData(old))) set(name, old);
    else if (same(before, after)) continue;
    else if (isData(value) && isData(old) && Array.isArray(value) === Array.isArray(old) && !Object.isFrozen(old)) {
      merge(old, value, before);
      set(name, old);
    } else {
      mod.values[name] = value;
      setAll(name, value);
    }
  }
  if (defaultExpression) mod.invalidate = true;

  const ms = performance.now() - started;
  const file = hot.ownerPath ?? '';
  if (problems.length) {
    console.warn('[hot-swap] reloading the page:', problems.join('; '));
    location.reload();
    return;
  }
  state.log.push({ file, ms, at: performance.now(), notes });
  if (state.log.length > 50) state.log.shift();
  console.info(`[hot-swap] ${file} swapped in ${ms.toFixed(1)} ms${notes.length ? ` (${notes.join(', ')})` : ''}`);
}

/** Time a whole update (fetch + evaluate + swap) from Vite's own events. */
function listen(hot) {
  // Vite drops a module's listeners when that module is re-evaluated, so the owner re-registers.
  if (state.listener && state.listener !== hot.ownerPath) return;
  state.listener = hot.ownerPath;
  hot.on('vite:beforeUpdate', () => { state.update = performance.now(); });
  hot.on('vite:afterUpdate', (payload) => {
    if (state.update === null) return;
    const ms = performance.now() - state.update;
    state.update = null;
    state.last = { ms, paths: payload.updates.map((u) => u.path), at: performance.now() };
    console.info(`[hot-swap] update applied in ${ms.toFixed(1)} ms without reload`);
  });
}

function patchClass(target, source) {
  const proto = target.prototype;
  const next = source.prototype;
  for (const key of Reflect.ownKeys(proto)) {
    if (key !== 'constructor' && !Object.prototype.hasOwnProperty.call(next, key)) delete proto[key];
  }
  for (const key of Reflect.ownKeys(next)) {
    if (key !== 'constructor') Object.defineProperty(proto, key, Object.getOwnPropertyDescriptor(next, key));
  }
  if (target === source) return;
  for (const key of Reflect.ownKeys(source)) {
    if (key === 'prototype' || key === 'length' || key === 'name') continue;
    const d = Object.getOwnPropertyDescriptor(source, key);
    if (d.get || d.set || typeof d.value === 'function') Object.defineProperty(target, key, d);
  }
}

/**
 * Constructor/field edits: rebuild live instances of opted-in classes. Returns the
 * instance count, or a reason string when the page has to reload instead.
 */
function rebuild(lineage, Next, name) {
  const protos = new Set(lineage.map((c) => c.prototype));
  const { hits, subclassed } = findInstances(protos, lineage);
  if (subclassed) return `${name}'s constructor changed and live subclass instances depend on it`;
  const instances = [...new Set(hits.map((h) => h.value))];
  if (!instances.length) return 0;
  if (typeof Next.prototype.hotRestore !== 'function') return `${name}'s constructor or fields changed (add hotRestore() to rebuild it live)`;
  const missing = instances.filter((i) => !state.args.has(i));
  if (missing.length) return `${name}: ${missing.length} live instance(s) can't be rebuilt`;
  for (const old of instances) {
    const fresh = new Next(...state.args.get(old));
    fresh.hotRestore(old); // takes over the old instance's state and disposes it
    for (const hit of hits) if (hit.value === old) hit.replace(fresh);
  }
  return instances.length;
}

function findInstances(protos, lineage) {
  const roots = [{ owner: globalThis, key: 'app', value: globalThis.app }];
  for (const mod of state.modules) for (const [key, value] of Object.entries(mod.values)) roots.push({ owner: null, key, value });
  const seen = new Set();
  const hits = [];
  let subclassed = false;
  const queue = [];
  const visit = (owner, key, value, kind) => {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    const proto = Object.getPrototypeOf(value);
    if (protos.has(proto)) {
      if (owner) hits.push({ value, replace: replacer(owner, key, value, kind) });
      return;
    }
    seen.add(value);
    if (lineage.some((c) => value instanceof c)) subclassed = true;
    if (skip(value)) return;
    queue.push(value);
  };
  for (const r of roots) visit(r.owner, r.key, r.value, 'prop');
  for (let i = 0; i < queue.length && seen.size < 400000; i++) {
    const obj = queue[i];
    if (obj instanceof Map) for (const [k, v] of obj) visit(obj, k, v, 'map');
    else if (obj instanceof Set) for (const v of obj) visit(obj, v, v, 'set');
    else for (const key of Object.keys(obj)) {
      let v;
      try { v = obj[key]; } catch { continue; }
      visit(obj, key, v, 'prop');
    }
  }
  // A hit seen again through another owner is still the same instance: collect all owners.
  return { hits, subclassed };
}

function replacer(owner, key, old, kind) {
  if (kind === 'map') return (fresh) => owner.set(key, fresh);
  if (kind === 'set') return (fresh) => { owner.delete(old); owner.add(fresh); };
  return (fresh) => { owner[key] = fresh; };
}

function skip(value) {
  return ArrayBuffer.isView(value) || value instanceof ArrayBuffer || value instanceof WeakMap || value instanceof WeakSet ||
    value instanceof Promise || (typeof Node !== 'undefined' && value instanceof Node) || value === globalThis ||
    (typeof WebGL2RenderingContext !== 'undefined' && value instanceof WebGL2RenderingContext);
}

/* ---- data signatures: what the source said, so runtime edits survive a merge ---- */

const isObject = (v) => v !== null && typeof v === 'object';
function isData(v) {
  if (!isObject(v)) return false;
  if (Array.isArray(v)) return true;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}

function signatures(values, shapes) {
  const sigs = {};
  for (const [name, value] of Object.entries(values)) if (!(name in shapes)) sigs[name] = signature(value);
  return sigs;
}

function signature(v, depth = 0) {
  if (typeof v === 'function') return `f:${v.toString()}`;
  if (!isObject(v)) return `p:${typeof v}:${String(v)}`;
  if (!isData(v) || depth > 40) return `x:${v.constructor?.name ?? 'object'}`;
  const k = Array.isArray(v) ? v.map((x) => signature(x, depth + 1)) : Object.fromEntries(Object.keys(v).map((key) => [key, signature(v[key], depth + 1)]));
  return { array: Array.isArray(v), k };
}

function same(a, b) {
  if (typeof a === 'string' || typeof b === 'string' || !a || !b) return a === b;
  if (a.array !== b.array) return false;
  const ka = Object.keys(a.k);
  if (ka.length !== Object.keys(b.k).length) return false;
  return ka.every((key) => key in b.k && same(a.k[key], b.k[key]));
}

/** Apply source edits (new vs previous source) to the live object; keep runtime-only changes. */
export function merge(target, source, before) {
  const prev = before && typeof before === 'object' ? before.k : null;
  for (const key of Object.keys(source)) {
    const next = source[key];
    const live = target[key];
    const was = prev?.[key];
    if (isData(next) && isData(live) && Array.isArray(next) === Array.isArray(live) && !Object.isFrozen(live)) merge(live, next, was);
    else if (!same(signature(next), was)) target[key] = next;
  }
  if (!prev) return;
  if (Array.isArray(target)) {
    if (source.length !== prev.length) target.length = source.length;
  } else for (const key of Object.keys(prev)) if (!(key in source)) delete target[key];
}
