import path from 'node:path';
import { parseAst } from 'vite';

/**
 * Dev-only hot swap for the game's plain-JS modules.
 *
 * Vite's default for a module with no HMR boundary is a full page reload, which
 * drops the S22 stream, the MediaPipe worker and ~40 s of tracking warm-up. This
 * plugin makes every module under src/ self-accepting and appends a call into
 * src/dev/hotSwap.js, which patches the live program instead of rebuilding it:
 * class methods land on the prototypes the running instances already use,
 * functions and constants are re-bound in every importer (ES live bindings), and
 * plain data objects are merged in place. Nothing is re-constructed, so the
 * camera, tracker, scene and renderer keep running.
 *
 * Source positions are kept: rewrites are same-length (`const` -> `let  `,
 * `#name` -> `$name`) and the swap code is appended after the last line.
 */
export const RUNTIME = '/src/dev/hotSwap.js';
const SKIP = /^src\/(?:main\.js$|dev\/|force\/phone-page\.js$)|\.worker\.js$/;

export function hotSwap() {
  let root = process.cwd();
  return {
    name: 'bending-hot-swap',
    apply: 'serve',
    configResolved(config) { root = config.root; },
    transform(code, id, options) {
      if (options?.ssr || id.includes('?') || !id.endsWith('.js')) return;
      const rel = path.relative(root, id).split(path.sep).join('/');
      if (!rel.startsWith('src/') || SKIP.test(rel) || code.includes('import.meta.hot')) return;
      const out = instrument(code);
      return out && { code: out, map: null };
    }
  };
}

/** Rewrite one module for hot swapping; null when it can't be parsed (Vite reports the error). */
export function instrument(code) {
  let ast;
  try { ast = parseAst(code); } catch { return null; }
  const edits = [];
  const imported = new Set();
  const decls = new Map(); // local name -> declaring statement
  const exported = new Set();
  let defaultExpression = false;

  const names = (pattern, out = []) => {
    if (!pattern) return out;
    if (pattern.type === 'Identifier') out.push(pattern.name);
    else if (pattern.type === 'ObjectPattern') for (const p of pattern.properties) names(p.type === 'RestElement' ? p.argument : p.value, out);
    else if (pattern.type === 'ArrayPattern') for (const p of pattern.elements) names(p?.type === 'RestElement' ? p.argument : p, out);
    else if (pattern.type === 'AssignmentPattern') names(pattern.left, out);
    else if (pattern.type === 'RestElement') names(pattern.argument, out);
    return out;
  };
  const declare = (node) => {
    if (!node) return [];
    if (node.type === 'VariableDeclaration') {
      const list = node.declarations.flatMap((d) => names(d.id));
      for (const name of list) decls.set(name, node);
      return list;
    }
    if ((node.type === 'FunctionDeclaration' || node.type === 'ClassDeclaration') && node.id) {
      decls.set(node.id.name, node);
      return [node.id.name];
    }
    return [];
  };

  for (const stmt of ast.body) {
    if (stmt.type === 'ImportDeclaration') for (const s of stmt.specifiers) imported.add(s.local.name);
    else if (stmt.type === 'ExportNamedDeclaration') {
      if (stmt.declaration) for (const name of declare(stmt.declaration)) exported.add(name);
      else if (!stmt.source) for (const s of stmt.specifiers) exported.add(s.local.name ?? s.local.value);
    } else if (stmt.type === 'ExportDefaultDeclaration') {
      const d = stmt.declaration;
      if ((d.type === 'FunctionDeclaration' || d.type === 'ClassDeclaration') && d.id) exported.add(declare(d)[0]);
      else defaultExpression = true;
    } else declare(stmt);
  }

  // Every top-level class is swappable (exported or not: live instances hold its prototype).
  const classes = [...decls].filter(([, node]) => node.type === 'ClassDeclaration').map(([name]) => name);
  const swappable = [...new Set([...exported, ...classes])].filter((name) => decls.has(name) && !imported.has(name));

  // `export const` bindings must be re-assignable so importers see the new value.
  const rewritten = new Set();
  for (const name of swappable) {
    const node = decls.get(name);
    if (node.type === 'VariableDeclaration' && node.kind === 'const' && !rewritten.has(node)) {
      rewritten.add(node);
      edits.push({ start: node.start, end: node.start + 5, text: 'let  ' });
    }
  }

  // Private names are per class *evaluation*: a new method can't read `#x` off an old
  // instance. `#x` -> `$x` (same length) keeps them shareable across swaps.
  walk(ast, null, (node, parent) => {
    if (node.type !== 'PrivateIdentifier') return;
    const brand = parent?.type === 'BinaryExpression' && parent.operator === 'in' && parent.left === node;
    edits.push({ start: node.start, end: node.end, text: brand ? `'$${node.name}'` : `$${node.name}` });
  });

  // A class whose constructor, fields or base change can't be patched into live
  // instances; the runtime then rebuilds opted-in instances or reloads. The
  // constructor records its arguments so a rebuild can construct the new version.
  const shapes = {};
  for (const name of classes) {
    const node = decls.get(name);
    const parts = [node.superClass ? code.slice(node.superClass.start, node.superClass.end) : ''];
    for (const member of node.body.body) {
      if (member.type === 'MethodDefinition' && member.kind !== 'constructor') continue;
      parts.push(code.slice(member.start, member.end));
      if (member.kind !== 'constructor') continue;
      const body = member.value.body;
      const track = '__hotSwap.track(this, arguments);';
      if (!node.superClass) edits.push({ start: body.start + 1, end: body.start + 1, text: track });
      else {
        const call = body.body.find((s) => s.type === 'ExpressionStatement' && s.expression.type === 'CallExpression' && s.expression.callee.type === 'Super');
        if (call) edits.push({ start: call.end, end: call.end, text: track });
      }
    }
    shapes[name] = hash(parts.join('\n'));
  }

  let out = '';
  let at = 0;
  for (const edit of edits.sort((a, b) => a.start - b.start)) {
    out += code.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  out += code.slice(at);
  const setter = swappable.map((n) => `case ${JSON.stringify(n)}: ${n} = __v; break;`).join(' ');
  return `${out}
;import * as __hotSwap from ${JSON.stringify(RUNTIME)};
if (import.meta.hot) {
  import.meta.hot.accept((__m) => __hotSwap.accepted(import.meta.hot, __m));
  __hotSwap.swap(import.meta.hot, { ${swappable.join(', ')} }, (__k, __v) => { switch (__k) { ${setter} } }, ${JSON.stringify(shapes)}, ${defaultExpression});
}
`;
}

function walk(node, parent, visit) {
  if (!node || typeof node.type !== 'string') return;
  visit(node, parent);
  for (const key in node) {
    const value = node[key];
    if (Array.isArray(value)) for (const child of value) walk(child, node, visit);
    else if (value && typeof value === 'object' && key !== 'loc') walk(value, node, visit);
  }
}

function hash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36) + text.length.toString(36);
}

/**
 * Only real game sources are watched. Test output, screenshots, capture and replay
 * dumps, docs and integration scripts land elsewhere in the checkout and are ignored,
 * so other sessions writing them cost the dev server nothing.
 */
export function watchIgnored(root) {
  const watched = /^(?:src|data|public|server)(?:\/|$)|^(?:index\.html|body-phone\.html|vite\.config\.js|package\.json|\.env(?:\..+)?)$/;
  const scratch = /\.(?:png|jpe?g|webp|gif|webm|mp4|mov|log|jsonl|swp|tmp|orig|rej)$|~$|(?:^|\/)\.DS_Store$/;
  return (file) => {
    const rel = path.relative(root, file).split(path.sep).join('/');
    if (!rel || rel.startsWith('..')) return false;
    return !watched.test(rel) || scratch.test(rel);
  };
}
