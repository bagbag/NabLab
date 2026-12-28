// WGSL to C++ (clang vectors), enough for the city's shaders. Kernels run a workgroup at a time; those with barriers phase by phase.
const T = (t) =>
  t
    .trim()
    .replace(/atomic<(\w+)>/g, '$1')
    .replace(/vec([234])f/g, 'float$1')
    .replace(/vec([234])u/g, 'uint$1')
    .replace(/vec([234])i/g, 'int$1')
    .replace(/vec([234])<bool>/g, 'int$1')
    .replace(/\bf32\b/g, 'float')
    .replace(/\bu32\b/g, 'u32');
const type = (t) => {
  t = t.trim();
  let m;
  if ((m = t.match(/^ptr<function,\s*(.*)>$/s))) return type(m[1]) + '*';
  if (t === 'mat3x3f') return 'Mat3';
  if ((m = t.match(/^array<(.*),\s*([\w\s+*]+)>$/s))) return `Arr<${type(m[1])}, ${m[2]}>`;
  if ((m = t.match(/^array<(.*)>$/s))) return `${type(m[1])}*`;
  return T(t);
};
const split = (s) => {
  const out = [];
  let d = 0,
    c = '';
  for (const ch of s) {
    if ('(<['.includes(ch)) d++;
    if (')>]'.includes(ch)) d--;
    if (ch === ',' && !d) {
      out.push(c);
      c = '';
    } else c += ch;
  }
  if (c.trim()) out.push(c);
  return out;
};
const expr = (s) =>
  s
    .replace(/(?<![\w.])(\d+\.\d*(?:e[+-]?\d+)?|\d+e[+-]?\d+)(?![\w.])/g, '$1f')
    .replace(/bitcast<([^>]+)>/g, (_, t) => `bitc<${T(t)}>`)
    .replace(/\barray<([^()]*?),\s*([\w\s]+)>\(/g, (_, t, n) => `mkarr<${type(t)}>(`)
    .replace(/\barray\(/g, 'mkarr0(')
    .replace(/\bvec([234])<bool>\(/g, 'mk$1b(')
    .replace(/\bvec([234])([fui])\(/g, 'mk$1$2(')
    .replace(/(?<![\w:.])(abs|sqrt|exp|pow|cos|sin|atan2|floor|round|max|min|clamp|fract|sign)\(/g, 'w::$1(')
    .replace(/\bmat3x3f\(/g, 'mkmat(')
    .replace(/\bf32\(/g, 'float(')
    .replace(/\bi32\(/g, 'int(')
    .replace(/\bmix\(/g, 'mix_(');
const stmts = (s) =>
  expr(s)
    .replace(/,(\s*\))/g, '$1')
    .replace(/\bvar\s+(\w+)\s*:\s*([^=;]+?)\s*(=|;)/g, (_, n, t, e) =>
      e === ';' ? `${type(t)} ${n}{};` : `${type(t)} ${n} =`,
    )
    .replace(/\bvar\s+(\w+)\s*=/g, 'auto $1 =')
    .replace(/\blet\s+(\w+)\s*:\s*([^=;]+?)\s*=/g, (_, n, t) => `const ${type(t)} ${n} =`)
    .replace(/\blet\s+(\w+)\s*=/g, 'const auto $1 =');
export function translate(src, ns, { crossing = {}, prelude = {} } = {}) {
  src = src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(?<![\w.])(or|long)\b/g, '$1_')
    .replace(/\/\/[^\n]*/g, '');
  const kernels = [],
    protos = [],
    bodies = [],
    decl = [];
  let binds = [],
    consts = [];
  // functions
  const re = /((?:@\w+(?:\([^)]*\))?\s*)*)\bfn\s+(\w+)\s*\(/g;
  let m,
    last = 0,
    rest = '';
  while ((m = re.exec(src))) {
    rest += src.slice(last, m.index);
    let i = re.lastIndex,
      d = 1;
    while (d) {
      if (src[i] === '(') d++;
      if (src[i] === ')') d--;
      i++;
    }
    const args = src.slice(re.lastIndex, i - 1);
    let j = src.indexOf('{', i);
    const ret = src.slice(i, j).replace('->', '').trim();
    let k = j + 1;
    d = 1;
    while (d) {
      if (src[k] === '{') d++;
      if (src[k] === '}') d--;
      k++;
    }
    const body = src.slice(j + 1, k - 1);
    last = re.lastIndex = k;
    const as = split(args)
      .filter((a) => a.trim())
      .map((a) => {
        const b = a.match(/@builtin\((\w+)\)/)?.[1],
          [n, t] = a.replace(/@builtin\(\w+\)/, '').split(/:(.*)/s);
        return { n: n.trim(), t: type(t), b };
      });
    const wg = m[1].match(/@workgroup_size\(([^)]*)\)/);
    if (wg) {
      const [sx, sy = 1] = wg[1].split(',').map(Number);
      kernels.push({ name: m[2], sx, sy, as, body });
      continue;
    }
    if (body.includes('workgroupBarrier')) {
      kernels.push({ name: m[2], inline: true, as, body });
      continue;
    }
    const sig = `static inline ${ret ? type(ret) : 'void'} ${m[2]}(${as.map((a) => `${a.t} ${a.n}`).join(', ')})`;
    protos.push(sig + ';');
    bodies.push(`${sig} {${stmts(body)}}`);
  }
  rest += src.slice(last);
  // structs, consts, vars
  rest = rest.replace(/\bstruct\s+(\w+)\s*\{([^}]*)\};?/g, (_, n, f) => {
    decl.push(
      `struct ${n} { ${split(f)
        .filter((x) => x.trim())
        .map((x) => {
          const [a, t] = x.split(/:(.*)/s);
          return `${type(t)} ${a.trim()};`;
        })
        .join(' ')} };`,
    );
    return '';
  });
  for (const c of rest.matchAll(/\bconst\s+(\w+)\s*(?::[^=]+)?=\s*([^;]+);/g))
    consts.push(`static const auto ${c[1]} = ${expr(c[2])};`);
  for (const v of rest.matchAll(/@group\(\d+\)\s*@binding\(\d+\)\s*var(<[^>]*>)?\s+(\w+)\s*:\s*([^;]+);/g))
    binds.push(
      /^texture/.test(v[3])
        ? `static Tex* ${v[2]};`
        : v[1].includes('uniform') || !/^array<[^,]*>$/.test(v[3].trim())
          ? `static ${type(v[3])}* ${v[2]}_p;\n#define ${v[2]} (*${ns}::${v[2]}_p)`
          : `static ${type(v[3])} ${v[2]};`,
    );
  const names = [...rest.matchAll(/@binding\(\d+\)\s*var(<[^>]*>)?\s+(\w+)\s*:\s*([^;]+);/g)]
    .filter(
      (v) => !/^texture/.test(v[3]) && (v[1].includes('uniform') || !/^array<[^,]*>$/.test(v[3].trim())),
    )
    .map((v) => v[2]);
  for (const v of rest.matchAll(/var<workgroup>\s+(\w+)\s*:\s*([^;]+);/g))
    decl.push(`static ${type(v[2])} ${v[1]};`);
  const wgz = [...rest.matchAll(/var<workgroup>\s+(\w+)\s*:\s*([^;]+);/g)]
    .filter((v) => !v[2].includes('array'))
    .map((v) => `${v[1]} = {};`)
    .join(' ');
  const out = [];
  for (const k of kernels.filter((k) => !k.inline)) {
    let body = k.body;
    for (const i of kernels.filter((x) => x.inline))
      body = body.replace(new RegExp(`(^|[;}\\s])${i.name}\\(([^)]*)\\);`, 'g'), (_, p, args) => {
        const v = args.split(',').map((x) => x.trim());
        let b = i.body;
        const map = Object.fromEntries(i.as.map((a, n) => [a.n, v[n]]));
        b = b.replace(new RegExp(`(?<![\\w.])(${Object.keys(map).join('|')})\\b`, 'g'), (x) =>
          /^\w+$/.test(map[x]) ? map[x] : `(${map[x]})`,
        );
        return `${p}\n${b}\n`;
      });
    // The first lets hold for the whole kernel.
    const lead = prelude[k.name] ?? 0;
    let head = '';
    for (let n = 0; n < lead; n++) {
      const e = body.indexOf(';') + 1;
      head += body.slice(0, e);
      body = body.slice(e);
    }
    // An early return for the whole group behind a uniform load.
    body = body.replace(
      /if \(!workgroupUniformLoad\(&(\w+)\)\) \{ return; \}/g,
      'workgroupBarrier(); UNIFORM_RETURN($1); workgroupBarrier();',
    );
    const phases = body.split(/workgroupBarrier\(\);/),
      bs = Object.fromEntries(k.as.map((a) => [a.b, a.n]));
    const cross = crossing[k.name] ?? [];
    const pre = cross.map(([t, n]) => `static ${t} ${n};`).join(' ');
    const loops = phases
      .map((p) => {
        const u = p.match(/^\s*UNIFORM_RETURN\((\w+)\);\s*$/);
        if (u) return `if (!${u[1]}) return;`;
        if (!p.trim()) return '';
        let b = stmts(head + p);
        for (const [, n] of cross) b = b.replace(new RegExp(`const auto ${n} =`), `${n} =`);
        return `for (u32 ly = 0; ly < ${k.sy}; ly++) for (u32 lx = 0; lx < ${k.sx}; lx++) [&] { ${bs.global_invocation_id ? `const uint3 ${bs.global_invocation_id} = {wg.x * ${k.sx} + lx, wg.y * ${k.sy} + ly, 0};` : ''} ${bs.local_invocation_id ? `const uint3 ${bs.local_invocation_id} = {lx, ly, 0};` : ''} ${bs.workgroup_id ? `const uint3 ${bs.workgroup_id} = wg;` : ''} ${bs.local_invocation_index ? `const u32 ${bs.local_invocation_index} = ly * ${k.sx} + lx;` : ''} ${b} }();`;
      })
      .join('\n');
    out.push(`static void ${k.name}(uint3 wg) { ${pre} ${wgz} ${loops} }`);
  }
  return `namespace ${ns} {\n${decl.join('\n')}\n${consts.join('\n')}\n${binds.join('\n')}\n${protos.join('\n')}\n${bodies.join('\n')}\n${out.join('\n')}\n${names.map((n) => `#undef ${n}`).join('\n')}\n}\n`;
}
