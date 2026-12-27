/** What the robot works out without a browser: which scenes, what is worth a look, and the contact sheet. */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';

/** As many as one run should play in about 3 minutes (set, not measured). */
export const most = 18;

/** Scene ids from ids and ranges of places in the catalogue, counted from 1. */
export function pick(args, ids) {
  const picked = args
    .split(/[\s,]+/u)
    .filter(Boolean)
    .flatMap((arg) => {
      const [, from, to] = arg.match(/^(\d+)-(\d+)$/u) ?? [];
      const found = from ? ids.slice(from - 1, Number(to)) : ids.filter((id) => id === arg);
      if (!found.length) {
        throw new Error(`No scene "${arg}": ${ids.length} scenes, by id or a range as 1-${most}.`);
      }
      return found;
    });
  if (!picked.length) {
    throw new Error(`Name scenes by id or as a range, as 1-${most}.`);
  }
  if (picked.length > most) {
    throw new Error(`${picked.length} scenes; at most ${most} a run.`);
  }
  return [...new Set(picked)];
}

/** Whether more than 0.2 % of the pixels (RGBA) are off by more than 10 levels (both set). */
function differs(a, b) {
  let off = 0;
  for (let i = 0; i < a.length; i += 4) {
    if ([0, 1, 2].some((c) => Math.abs(a[i + c] - (b[i + c] ?? b[c])) > 10)) {
      off++;
    }
  }
  return off > a.length / 2000;
}

/** Of one colour: nothing differs from its first pixel (past its end, `differs` reads `b` as that one pixel). */
const empty = (pixels) => !differs(pixels, pixels.slice(0, 4));

/**
 * `flags` are worth a look, `notes` only explain. `pictures` are two before the first action, one shortly after it
 * and one later; `clocks` the scene's time at the last two.
 */
export function judge({ pictures: [first, before, soon, later], clocks, paused, text, errors, action }) {
  const flags = errors.map((error) => `console: ${error}`);
  const notes = [];
  const broken = text.match(/NaN|Infinity/u);
  if (broken) {
    flags.push(`shows ${broken[0]}`);
  }
  if (empty(later)) {
    flags.push('empty picture');
  }
  if (!differs(soon, later) && clocks[0] === clocks[1]) {
    flags.push(paused ? 'stopped: paused' : 'stopped');
  }
  if (!differs(soon, later) && clocks[0] !== clocks[1]) {
    notes.push('picture stood still while the clock ran');
  }
  if (!action) {
    notes.push('no first action found');
  } else if (differs(first, before)) {
    notes.push('moving before the action: judge its effect by eye');
  } else if (!differs(before, soon) && !differs(before, later)) {
    flags.push('nothing changed after the action');
  }
  return { flags, notes };
}

const escape = (value) => String(value).replace(/[&<>"]/gu, (c) => `&#${c.charCodeAt(0)};`);

/** The sheet's page: scenes with flags first. */
export function sheet(records) {
  const rows = records
    .toSorted((a, b) => Number(!a.flags.length) - Number(!b.flags.length) || a.id.localeCompare(b.id))
    .map(({ id, action, hint, flags, notes = [], shots = [] }) => {
      const images = shots.map((src) => `<a href="${src}"><img src="${src}" loading="lazy"></a>`).join('');
      const lines = [action && `did: ${action}`, hint && `card: ${hint}`, ...notes].filter(Boolean);
      return `<section${flags.length ? ' class="flagged"' : ''}><h2>${escape(id)}</h2>
<p>${lines.map(escape).join(' · ')}</p><ul>${flags.map((f) => `<li>${escape(f)}</li>`).join('')}</ul>
<div>${images}</div></section>`;
    });
  return `<!doctype html><meta charset="utf-8"><title>Scene robot</title><style>
body{font:14px system-ui;background:#111;color:#ddd}.flagged h2,li{color:#f86}div{display:flex;gap:6px}
a{flex:1}img{width:100%}</style>
<p>Before the action, shortly after it, some seconds later.</p>
${rows.join('\n')}\n`;
}

/** Playwright's global teardown: the sheet of what the scenes left behind. */
export default function writeSheet() {
  const folder = `${process.env.FX_BROWSER_ARTIFACTS_DIR}/robot`;
  const records = readdirSync(folder)
    .filter((file) => file.endsWith('.json'))
    .map((file) => JSON.parse(readFileSync(`${folder}/${file}`, 'utf8')));
  writeFileSync(`${folder}/index.html`, sheet(records));
  console.log(`contact sheet: ${folder}/index.html`);
}
