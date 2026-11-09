import { expect, test } from 'vite-plus/test';

import { pruneWgsl } from '../runtime/field-wgsl';

const module = `
struct S { a: f32, }
@group(0) @binding(0) var<storage,read> data: array<f32>;
const K = 2.0; // note
fn leaf(x: f32) -> f32 { return x * K; }
fn mid(x: f32) -> f32 { return leaf(x) + 1.0; }
fn unused(x: f32) -> f32 { return mid(x); }
fn orphan() -> f32 { return unused(1.0); }
@compute @workgroup_size(64) fn main() { var s: S; s.a = mid(data[0]); }
@compute @workgroup_size(1) fn other() { let v = orphan(); }
`;

test('prunes functions the entry points never reach and keeps every other declaration', () => {
  const pruned = pruneWgsl(module, ['main']);
  expect(pruned).toContain('fn leaf');
  expect(pruned).toContain('fn mid');
  expect(pruned).toContain('fn main');
  expect(pruned).not.toMatch(/fn (unused|orphan|other)\b/);
  expect(pruned).toContain('struct S');
  expect(pruned).toContain('var<storage,read> data');
  expect(pruned).toContain('const K');
  expect(pruned).not.toContain('// note');
});

test('keeps what any of several entry points reaches', () => {
  expect(pruneWgsl(module, ['main', 'other'])).toMatch(/fn unused[\s\S]*fn orphan/);
});
