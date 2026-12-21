// Renders assets/*.svg and README.md from data/config.json and data/stats.json.
// Usage: node scripts/render.mjs                README points at ./assets (for previewing)
//        node scripts/render.mjs --pin          README points at the images as of HEAD, so
//                                               GitHub's image cache never serves an older copy
//        node scripts/render.mjs --pin=<sha>    same, for a commit other than HEAD
import { readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import {
  Doc, wrap, measure, fmt, esc, starFill, fork, tri, terrain, contours, stream, smooth,
} from './lib.mjs';

const root = new URL('..', import.meta.url);
const config = JSON.parse(await readFile(new URL('data/config.json', root), 'utf8'));
const stats = JSON.parse(await readFile(new URL('data/stats.json', root), 'utf8'));
const pinArg = process.argv.find((a) => a === '--pin' || a.startsWith('--pin='));
const pin = Boolean(pinArg);
const W = 900; // wide images
const N = 420; // narrow images, shown below 600 px
const today = stats.fetchedAt.slice(0, 10);
const repo = (full) => stats.repoStats[full] ?? { stars: 0, forks: 0, language: null, release: null };
const short = (full) => full.split('/')[1];

const files = new Map(); // name → svg
// Draw once per variant: light and dark at full width, and a narrow one that follows the
// reader's colour scheme by itself.
function emit(name, draw, { narrow = true } = {}) {
  for (const variant of ['light', 'dark']) files.set(`${name}-${variant}.svg`, draw({ variant, wide: true }));
  if (narrow) files.set(`${name}-narrow.svg`, draw({ variant: 'auto', wide: false }));
}

// ---------------------------------------------------------------- hero: an island of the work
// The projects are peaks on an island, height by stars. Every 16 s the sheet tilts, the contour
// levels rise to their height as stacked, filled slices, the island turns once round and settles
// flat again. All of it is 2D transforms (lift ∘ tilt ∘ spin), which an <img> SVG can animate.
const smoothstep = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

function mapLayer(doc, { x0, y0, w, h, lift }) {
  const cx = x0 + w * 0.52; const cy = y0 + h * 0.5;
  const rx = w * 0.44; const ry = h * 0.44;
  // Relief is spread over the real range of the peaks, not over zero-to-max, so the top project
  // reads as a summit even when every star count is small.
  const stars = config.peaks.map((p) => repo(p.repo).stars);
  const hi = Math.max(...stars, 1); const lo = Math.min(...stars, 0);
  const rank = (s) => (hi === lo ? 1 : (Math.log10(s + 1) - Math.log10(lo + 1)) / (Math.log10(hi + 1) - Math.log10(lo + 1)));
  const peaks = config.peaks.map((p) => {
    const t = rank(repo(p.repo).stars);
    const size = Math.min(w, h * 1.9);
    return { ...p, x: x0 + p.x * w, y: y0 + p.y * h, h: 0.3 + 0.7 * t, r: size * (0.04 + 0.08 * t) };
  });
  const land = terrain({ w, h, peaks, seed: 11 });
  const dist = (x, y) => Math.hypot((x - cx) / rx, (y - cy) / ry);
  // Shore falls away towards the rim, so every contour closes into a loop on the island.
  const field = (x, y) => (land(x, y) + 0.12) * (1 - smoothstep(0.6, 1, dist(x, y))) - 0.01;

  let top = 0;
  for (let y = y0; y <= y0 + h; y += 4) for (let x = x0; x <= x0 + w; x += 4) top = Math.max(top, field(x, y));
  const count = 15;
  const levels = Array.from({ length: count }, (_, k) => 0.06 + (k * (top * 0.96 - 0.06)) / (count - 1));
  const lines = contours(field, { x0, y0, w, h, cell: 3, levels });

  const summit = (p) => {
    let [x, y] = [p.x, p.y];
    for (let k = 0; k < 20; k += 1) {
      const gx = field(x + 1, y) - field(x - 1, y);
      const gy = field(x, y + 1) - field(x, y - 1);
      const g = Math.hypot(gx, gy);
      if (g < 1e-5) break;
      x += (gx / g) * 0.8; y += (gy / g) * 0.8;
    }
    return [x, y];
  };
  const box = { x0, y0, w, h };
  const main = summit(peaks[0]);
  const rivers = [[13, 12], [-14, 9]].map(([dx, dy]) => stream(field, [main[0] + dx, main[1] + dy], box));
  const second = summit(peaks[1]);
  rivers.push(stream(field, [second[0] + 10, second[1] + 10], box));

  // Surf: rings around the shore that wobble a little.
  const surf = [1.02, 1.1].map((r0, i) => {
    const pts = [];
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 60) {
      const r = r0 + 0.018 * Math.sin(a * 5 + i * 2) + 0.012 * Math.sin(a * 9 + i);
      pts.push([cx + rx * r * Math.cos(a), cy + ry * r * Math.sin(a)]);
    }
    return smooth(pts, true);
  });

  const r1 = (v) => Math.round(v * 10) / 10;
  const css = [
    `.tilt,.spin{transform-origin:${r1(cx)}px ${r1(cy)}px}`,
    // 20 s: flat for a while, rise and tilt, one full turn, settle back.
    `@keyframes lift{0%,20%{transform:translateY(0)}34%,68%{transform:translateY(calc(var(--z) + ${r1(lift * 0.42)}px))}82%,100%{transform:translateY(0)}}`,
    '.lift{animation:lift 20s cubic-bezier(.65,0,.35,1) infinite}',
    '@keyframes tilt{0%,18%{transform:scaleY(1)}32%,70%{transform:scaleY(.42)}84%,100%{transform:scaleY(1)}}',
    '.tilt{animation:tilt 20s cubic-bezier(.65,0,.35,1) infinite}',
    '@keyframes spin{0%,22%{transform:rotate(0)}80%,100%{transform:rotate(360deg)}}',
    '.spin{animation:spin 20s cubic-bezier(.5,0,.5,1) infinite}',
    '@keyframes ov{0%,16%{opacity:1}22%,80%{opacity:0}88%,100%{opacity:1}}',
    '.ov{animation:ov 20s ease-in-out infinite}',
  ].join('');

  // Lowest level first, so each higher slice covers what lies behind it once lifted.
  const stack = (inner, z, extra = '') => `<g class="lift" style="--z:${r1(-z)}px${extra}"><g class="tilt"><g class="spin">${inner}</g></g></g>`;
  let out = '<g fill="none" stroke-linecap="round" stroke-linejoin="round">';
  for (const d of surf) out += stack(`<path class="sr flow" vector-effect="non-scaling-stroke" stroke-width="1" stroke-dasharray="4 8" opacity=".55" d="${d}"/>`, 0);
  lines.forEach((l, k) => {
    if (!l.d) return;
    const index = k % 5 === 4;
    const delay = ((lines.length - 1 - k) * 0.2).toFixed(2);
    const path = `<path class="${index ? 'sx' : 'st'} rip p" fill-rule="evenodd" vector-effect="non-scaling-stroke" `
      + `style="--base:var(${index ? '--topoIdx' : '--topo'});animation-delay:${delay}s" stroke-width="${index || k === 0 ? 1.1 : 0.75}" d="${l.d}"/>`;
    out += stack(path, ((k + 1) / lines.length) * lift);
  });
  out += '</g>';

  // Everything that only makes sense on the flat sheet fades out while the island turns.
  let flat = '<g class="ov"><g fill="none" stroke-linecap="round">';
  for (const d of rivers) {
    flat += `<path class="sr" stroke-width="1.2" opacity=".45" d="${d}"/>`;
    flat += `<path class="sr flow" stroke-width="1.3" stroke-dasharray="4 8" d="${d}"/>`;
  }
  flat += '</g>';
  const taken = [];
  const overlaps = (b) => taken.some((t) => b.x < t.x + t.w && t.x < b.x + b.w && b.y < t.y + t.h && t.y < b.y + b.h);
  peaks.forEach((p, k) => {
    const [sx, sy] = summit(p);
    const name = short(p.repo).toUpperCase();
    const label = `${name}  ${fmt(repo(p.repo).stars)}`;
    const lw = measure(label, 'mono', 10.5, 0.6);
    const tries = [[sx + 10, sy + 1], [sx - 10 - lw, sy + 1], [sx - lw / 2, sy + 19], [sx - lw / 2, sy - 13]];
    const fits = ([lx, ly]) => lx > x0 + 4 && lx + lw < x0 + w - 4 && ly - 12 > y0 && ly + 4 < y0 + h;
    const [lx, ly] = tries.find((t) => fits(t) && !overlaps({ x: t[0] - 2, y: t[1] - 12, w: lw + 4, h: 16 })) ?? tries[0];
    taken.push({ x: lx - 2, y: ly - 12, w: lw + 4, h: 16 }, { x: sx - 6, y: sy - 6, w: 12, h: 12 });
    flat += `<g class="in" style="animation-delay:${(0.6 + k * 0.3).toFixed(1)}s">`;
    if (k === 0) flat += `<circle class="ping sa" cx="${sx}" cy="${sy}" r="13" fill="none" stroke-width="1"/>`;
    flat += `<circle class="p" cx="${sx}" cy="${sy - 0.5}" r="6.5" opacity=".85"/>`;
    flat += tri(sx, sy, k === 0 ? 'a' : 'm', k === 0 ? 4.6 : 3.6);
    flat += `<rect class="p" x="${lx - 2}" y="${ly - 12}" width="${lw + 4}" height="15" opacity=".8"/>`;
    flat += doc.text(name, { f: 'mono', size: 10.5, x: lx, y: ly, cls: k === 0 ? 'i' : 'm', ls: 0.6 });
    flat += doc.text(fmt(repo(p.repo).stars), { f: 'mono', size: 10.5, x: lx + lw, y: ly, cls: 'y', anchor: 'end', ls: 0.6 });
    flat += '</g>';
  });
  flat += `<g class="scan" style="--scan:${w + 60}px"><rect x="${x0 - 60}" y="${y0}" width="60" height="${h}" fill="url(#sg)"/>`
    + `<path class="sa" d="M${x0} ${y0}V${y0 + h}" stroke-width="1" opacity=".55"/></g>`;
  flat += '</g>';

  // Sheet furniture: corner marks, edge ticks, north arrow, sheet number.
  let frame = '<g fill="none" stroke-width="1" class="sf" opacity=".7">';
  const c = 9;
  frame += `<path d="M${x0} ${y0 + c}V${y0}H${x0 + c}M${x0 + w - c} ${y0}H${x0 + w}V${y0 + c}M${x0 + w} ${y0 + h - c}V${y0 + h}H${x0 + w - c}M${x0 + c} ${y0 + h}H${x0}V${y0 + h - c}"/>`;
  for (let x = x0 + 40; x < x0 + w - 20; x += 40) frame += `<path d="M${x} ${y0}v3M${x} ${y0 + h}v-3"/>`;
  for (let y = y0 + 40; y < y0 + h - 20; y += 40) frame += `<path d="M${x0 + w} ${y}h-3"/>`;
  const nx = x0 + w - 18; const ny = y0 + 18;
  frame += `<path d="M${nx} ${ny + 13}V${ny}m-3 4 3-4 3 4"/></g>`;
  frame += doc.text('N', { f: 'mono', size: 8.5, x: nx, y: ny + 23, cls: 'f', anchor: 'middle' });

  const clip = `<clipPath id="c"><rect x="${x0}" y="${y0}" width="${w}" height="${h}"/></clipPath>`
    + '<linearGradient id="sg" x1="0" x2="1"><stop class="ga" offset="0" stop-opacity="0"/><stop class="ga" offset="1" stop-opacity=".16"/></linearGradient>';
  return { body: `${out}<g clip-path="url(#c)">${flat}</g>${frame}`, defs: clip, css };
}

// The name: letters rise one by one, then a light passes over them now and then.
// The handle types itself out after, with a caret.
function nameBlock(doc, { y, size, ls, handleSize }) {
  const name = config.name;
  const nameW = measure(name, 'light', size, ls);
  let out = doc.text(name, {
    f: 'light', size, x: -2, y, cls: 'i', ls,
    each: (i) => `class="ch" style="animation-delay:${(0.15 + i * 0.14).toFixed(2)}s"`,
  });
  // the sheen, masked by the letters themselves
  const mask = `<mask id="nm" maskUnits="userSpaceOnUse" x="-4" y="${y - size}" width="${nameW + 8}" height="${size * 1.3}">${doc.text(name, { f: 'light', size, x: -2, y, cls: 'mw', ls })}</mask>`
    + `<linearGradient id="shg" gradientUnits="userSpaceOnUse" x1="-70" x2="0"><stop class="ga" offset="0" stop-opacity="0"/><stop class="ga" offset=".5" stop-opacity=".95"/><stop class="ga" offset="1" stop-opacity="0"/></linearGradient>`;
  out += `<g mask="url(#nm)"><rect class="sheen" x="-70" y="${y - size}" width="70" height="${size * 1.3}" fill="url(#shg)" style="--sheen:${r(nameW + 80)}px"/></g>`;
  const hx = nameW + (size > 45 ? 14 : 12);
  const user = config.user;
  out += doc.text(user, {
    f: 'mono', size: handleSize, x: hx, y: y - 2, cls: 'a',
    each: (i) => `class="ty" style="animation-delay:${(0.9 + i * 0.07).toFixed(2)}s"`,
  });
  const uw = measure(user, 'mono', handleSize);
  out += `<rect class="a caret" x="${r(hx + uw + 3)}" y="${y - 2 - handleSize * 0.8}" width="${r(handleSize * 0.55)}" height="${r(handleSize)}"/>`;
  const css = [
    '@keyframes ch{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:none}}',
    '.ch{animation:ch 1s cubic-bezier(.2,.8,.2,1) both}',
    '@keyframes sheen{0%,62%{transform:translateX(0)}82%,100%{transform:translateX(var(--sheen))}}',
    '.sheen{animation:sheen 8s cubic-bezier(.5,0,.5,1) 1.4s infinite}.mw{fill:#fff}',
    '@keyframes ty{from{opacity:0}to{opacity:1}}.ty{animation:ty .01s steps(1) both}',
    '@keyframes caret{0%,49%{opacity:1}50%,100%{opacity:0}}.caret{animation:caret 1.1s steps(1) infinite}',
  ].join('');
  return { body: out, defs: mask, css };
}
const r = (v) => Math.round(v * 100) / 100;

function statRow(doc, { x, y, max, size = 19 }) {
  const items = [
    [fmt(stats.stars), config.stats.stars, 'y'],
    [String(stats.repos), config.stats.repos, 'i'],
    [fmt(stats.contributions), config.stats.contributions, 'i'],
  ];
  const ls = size * 0.6;
  let out = '';
  let cx = x; let cy = y;
  for (const [k, [num, label, cls]] of items.entries()) {
    const nw = measure(num, 'mono', size);
    const lw = measure(label, 'mono', ls, 1.2);
    if (cx > x && cx + nw + 7 + lw > x + max) { cx = x; cy += size + 12; }
    out += doc.odometer(num, { f: 'mono', size, x: cx, y: cy, cls, at: 1.1 + k * 0.25 });
    out += doc.text(label, { f: 'mono', size: ls, x: cx + nw + 7, y: cy - 1, cls: 'f', ls: 1.2 });
    cx += nw + 7 + lw + 28;
  }
  return { out, bottom: cy };
}

emit('hero', ({ variant, wide }) => {
  const doc = new Doc();
  const step = (k) => `</g><g class="in" style="animation-delay:${(0.5 + k * 0.12).toFixed(2)}s">`;
  if (wide) {
    const map = mapLayer(doc, { x0: 450, y0: 10, w: 450, h: 230, lift: 84 });
    const nm = nameBlock(doc, { y: 82, size: 56, ls: 5, handleSize: 15 });
    let body = `${map.body}${nm.body}<g>`;
    body += step(2);
    body += doc.text(config.roles, { f: 'mono', size: 13, x: 0, y: 128, cls: 'a', ls: 1.5, decode: { at: 0.7, step: 0.035 } });
    const zh = wrap(config.taglineZh, 'sans', 18.5, 430);
    zh.forEach((line, k) => { body += doc.text(line, { size: 18.5, x: 0, y: 163 + k * 30, cls: 'm' }); });
    const y = 163 + (zh.length - 1) * 30 + 58;
    body += step(4) + statRow(doc, { x: 0, y, max: 440 }).out;
    body += '</g>';
    return doc.svg({ w: W, h: 250, label: `${config.name} · ${config.user}`, body, variant, defs: map.defs + nm.defs, css: map.css + nm.css });
  }
  const map = mapLayer(doc, { x0: 0, y0: 4, w: N, h: 184, lift: 64 });
  const nm = nameBlock(doc, { y: 252, size: 48, ls: 4, handleSize: 14 });
  let body = `${map.body}${nm.body}<g>`;
  body += step(2);
  let y = 322;
  body += doc.text(config.roles, { f: 'mono', size: 12, x: 0, y: 294, cls: 'a', ls: 1.3, decode: { at: 0.7, step: 0.035 } });
  const zh = wrap(config.taglineZh, 'sans', 18, N - 6);
  zh.forEach((line, k) => { body += doc.text(line, { size: 18, x: 0, y: y + k * 29, cls: 'm' }); });
  y += (zh.length - 1) * 29 + 52;
  const row = statRow(doc, { x: 0, y, max: N, size: 18 });
  body += step(4) + `${row.out}</g>`;
  return doc.svg({ w: N, h: row.bottom + 14, label: `${config.name} · ${config.user}`, body, variant, defs: map.defs + nm.defs, css: map.css + nm.css });
});

// ---------------------------------------------------------------- section labels
// stars: an optional total shown at the right, in the star colour.
function label(section, stars = null) {
  emit(`label-${section.id}`, ({ variant, wide }) => {
    const doc = new Doc();
    const w = wide ? W : N;
    const y = 34;
    let body = doc.text(section.no, { f: 'mono', size: 13, x: 0, y, cls: 'a', ls: 1 });
    body += doc.text(section.zh, { f: 'medium', size: 21, x: 34, y: y + 1, cls: 'i' });
    const x = 34 + measure(section.zh, 'medium', 21) + 16;
    let end = w;
    if (stars !== null) {
      const t = fmt(stars);
      const tw = measure(t, 'mono', 14);
      body += starFill(w - tw - 19, y + 0.5, 14);
      body += doc.text(t, { f: 'mono', size: 14, x: w, y: y + 0.5, cls: 'y', anchor: 'end' });
      end = w - tw - 32;
    }
    body += `<path class="sh" d="M${x} ${y - 6}H${end}" stroke-width="1"/>`;
    body += `<path class="sa pk" pathLength="1" d="M${x} ${y - 6}H${end}" stroke-width="1.6" stroke-linecap="round" style="animation-delay:${section.no.length ? (Number(section.no) || 1) * 0.7 : 0}s"/>`;
    return doc.svg({ w, h: 52, label: `${section.zh} · ${section.en}`, body, variant });
  });
}

// ---------------------------------------------------------------- featured: ViteEditor
// A browser window holding the editor: file tree on the left, Markdown source in the middle,
// the rendered page on the right, with the same contour country inside its cover image.
function editorWindow(doc, { x, y, s }) {
  const p = (v) => Math.round(v * s * 100) / 100;
  let out = `<g transform="translate(${x} ${y})" fill="none" stroke-width="1" stroke-linecap="round" stroke-linejoin="round">`;
  // outer: a browser — controls on the left, the address in a pill, publish on the right
  out += `<rect class="sm" x="0" y="0" width="${p(280)}" height="${p(164)}" rx="${p(4)}" opacity=".6"/>`;
  out += `<path class="sm" opacity=".6" d="M0 ${p(22)}H${p(280)}"/>`;
  [0, 1, 2].forEach((k) => { out += `<circle class="sm" cx="${p(11 + k * 9)}" cy="${p(11)}" r="${p(2.3)}"/>`; });
  out += `<rect class="sf" x="${p(48)}" y="${p(5)}" width="${p(150)}" height="${p(12)}" rx="${p(6)}" opacity=".7"/>`;
  out += doc.text('cubeyu.github.io/ViteEditor', { f: 'mono', size: p(7.6), x: p(55), y: p(13.6), cls: 'f' });
  out += `<rect class="a" x="${p(242)}" y="${p(6)}" width="${p(28)}" height="${p(10)}" rx="${p(3)}" opacity=".85"/>`;
  // file tree | Markdown | preview
  out += `<path class="sh" d="M${p(56)} ${p(22)}V${p(164)}M${p(172)} ${p(22)}V${p(164)}"/>`;
  [26, 18, 30, 22, 16, 28, 20, 24].forEach((w, k) => {
    const yy = 31 + k * 13; const on = k === 2;
    const c = on ? 'sa' : 'sf';
    out += `<rect class="${c}" x="${p(10)}" y="${p(yy + 2)}" width="${p(5)}" height="${p(6)}" rx="${p(1)}" opacity="${on ? 1 : '.7'}"/>`;
    out += `<rect class="${c}" x="${p(19)}" y="${p(yy + 4)}" width="${p(w)}" height="${p(1.8)}" rx="${p(.9)}" opacity="${on ? 1 : '.7'}"/>`;
  });
  // Markdown source: a heading, a paragraph, the selected line, then more prose
  out += `<rect class="sa" x="${p(64)}" y="${p(32.5)}" width="${p(3)}" height="${p(7)}" rx="${p(1)}"/>`;
  out += `<rect class="i" x="${p(71)}" y="${p(34)}" width="${p(44)}" height="${p(3.6)}" rx="${p(1.8)}" opacity=".85"/>`;
  [[47, 70, 'm'], [56, 58, 'm'], [65, 78, 'm'], [83, 64, 'f'], [92, 52, 'm'], [101, 70, 'f'], [110, 40, 'm']].forEach(([yy, w, c]) => {
    out += `<rect class="${c}" x="${p(64)}" y="${p(yy)}" width="${p(w)}" height="${p(2)}" rx="${p(1)}" opacity=".8"/>`;
  });
  out += `<rect class="a" x="${p(62)}" y="${p(71)}" width="${p(52)}" height="${p(9)}" rx="${p(2)}" opacity=".12"/>`;
  out += `<rect class="a" x="${p(64)}" y="${p(74)}" width="${p(46)}" height="${p(2)}" rx="${p(1)}"/>`;
  out += `<rect class="a caret" x="${p(112.5)}" y="${p(71.5)}" width="${p(1.5)}" height="${p(8)}"/>`;
  // the rendered preview: title, byline, three lines, a cover image, a caption
  out += `<rect class="i" x="${p(182)}" y="${p(32)}" width="${p(52)}" height="${p(4.6)}" rx="${p(2.3)}" opacity=".85"/>`;
  out += `<rect class="f" x="${p(182)}" y="${p(41)}" width="${p(26)}" height="${p(2)}" rx="${p(1)}" opacity=".8"/>`;
  [[50, 82], [57, 74], [64, 58]].forEach(([yy, w]) => {
    out += `<rect class="m" x="${p(182)}" y="${p(yy)}" width="${p(w)}" height="${p(2)}" rx="${p(1)}" opacity=".75"/>`;
  });
  const ix = p(182); const iy = p(75); const iw = p(88); const ih = p(46);
  out += `<clipPath id="pv"><rect x="${ix}" y="${iy}" width="${iw}" height="${ih}" rx="${p(3)}"/></clipPath>`;
  const field = terrain({ w: iw, h: ih, seed: 3, peaks: [{ x: ix + iw * 0.4, y: iy + ih * 0.64, h: 1, r: iw * 0.36 }, { x: ix + iw * 0.82, y: iy + ih * 0.3, h: 0.5, r: iw * 0.2 }] });
  const lines = contours(field, { x0: ix, y0: iy, w: iw, h: ih, cell: 2, levels: Array.from({ length: 8 }, (_, k) => 0.08 + k * 0.09) });
  out += '<g clip-path="url(#pv)">';
  lines.forEach((l, k) => {
    if (!l.d) return;
    const index = k % 4 === 3;
    const delay = (1.2 + (lines.length - 1 - k) * 0.22).toFixed(2);
    out += `<path class="${index ? 'sx' : 'st'} rip" style="--base:var(${index ? '--topoIdx' : '--topo'});animation-delay:${delay}s" stroke-width="${index ? 1 : 0.7}" d="${l.d}"/>`;
  });
  out += `<circle class="a" cx="${p(257)}" cy="${p(86)}" r="${p(3.2)}" opacity=".8"/>`;
  out += '</g>';
  out += `<rect class="ss" x="${ix}" y="${iy}" width="${iw}" height="${ih}" rx="${p(3)}" stroke-width="1"/>`;
  [[130, 62], [137, 48]].forEach(([yy, w]) => {
    out += `<rect class="f" x="${p(182)}" y="${p(yy)}" width="${p(w)}" height="${p(2)}" rx="${p(1)}" opacity=".75"/>`;
  });
  // the editor pane draws itself in, once
  out += `<rect class="sa draw" pathLength="1" x="${p(60)}" y="${p(27)}" width="${p(108)}" height="${p(133)}" rx="${p(4)}" stroke-width="1.1"/>`;
  // a cursor doing the rounds: the selected line, the publish button, the cover image
  const cx = p(118); const cy = p(79);
  const arrow = `M${cx} ${cy}l0 ${p(12)} ${p(3.2)}-${p(3.1)} ${p(4.6)} 0z`;
  out += '<g class="cur">';
  out += `<circle class="sa click" cx="${cx}" cy="${cy}" r="${p(9)}" stroke-width="1"/>`;
  out += `<path class="p" stroke="none" d="${arrow}"/><path class="si" stroke-width="1.1" d="${arrow}"/>`;
  out += '</g></g>';
  const at = (dx, dy) => `transform:translate(${p(dx)}px,${p(dy)}px)`;
  const css = [
    `@keyframes cur{0%,8%{${at(0, 0)}}20%,32%{${at(-46, 34)}}46%,58%{${at(136, -68)}}72%,84%{${at(72, 40)}}96%,100%{${at(0, 0)}}}`,
    '.cur{animation:cur 10s cubic-bezier(.65,0,.35,1) infinite}',
    '@keyframes click{0%,20%,34%,46%,60%,72%,86%,100%{opacity:0;transform:scale(.2)}',
    '22%,48%,74%{opacity:.9;transform:scale(.25)}30%,56%,82%{opacity:0;transform:scale(1)}}',
    '.click{transform-box:fill-box;transform-origin:center;animation:click 10s linear infinite}',
    '@keyframes blink{0%,49%{opacity:1}50%,100%{opacity:0}}',
    '.caret{animation:blink 1.1s steps(1) infinite}',
  ].join('');
  return { body: out, css };
}

// Stars (gold), forks, then language and release.
function meta(doc, full, { x, y, size = 15 }) {
  const r = repo(full);
  const tail = [r.language, r.release?.tag].filter(Boolean).join(' · ');
  let cx = x;
  let out = starFill(cx, y, size);
  out += doc.odometer(fmt(r.stars), { f: 'mono', size, x: cx + size + 5, y, cls: 'y', at: 0.8 });
  cx += size + 5 + measure(fmt(r.stars), 'mono', size) + 20;
  if (r.forks) {
    out += fork(cx, y - size * 0.8, 'sm', size / 13);
    out += doc.text(fmt(r.forks), { f: 'mono', size, x: cx + size + 4, y, cls: 'm' });
    cx += size + 4 + measure(fmt(r.forks), 'mono', size) + 20;
  }
  if (tail) out += doc.text(tail, { f: 'mono', size: size - 2, x: cx, y, cls: 'f' });
  return out;
}

// Right-hand column of a row: the star count once there are some to speak of, else the language.
function starCell(doc, r, { x, y, size, sub = null, subSize }) {
  let out = '';
  const starred = r.stars >= 10;
  if (starred) {
    const t = fmt(r.stars);
    out += starFill(x - measure(t, 'mono', size) - size - 4, y, size);
    out += doc.text(t, { f: 'mono', size, x, y, cls: 'y', anchor: 'end' });
  } else if (r.language) {
    out += doc.text(r.language, { f: 'mono', size: size - 3, x, y: y - 1, cls: 'm', anchor: 'end' });
  }
  const tail = sub ?? [starred ? r.language : null, r.release?.tag].filter(Boolean).join(' · ');
  if (tail && subSize) out += doc.text(tail, { f: 'mono', size: subSize, x, y: y + 29, cls: 'f', anchor: 'end' });
  return out;
}

function featured(section) {
  const f = section.featured;
  emit(`featured-${short(f.repo).toLowerCase()}`, ({ variant, wide }) => {
    const doc = new Doc();
    const name = short(f.repo);
    if (wide) {
      let body = '<g class="in">';
      body += doc.text(f.kicker, { f: 'mono', size: 12, x: 0, y: 34, cls: 'a', ls: 1.6, decode: { at: 0.6, step: 0.045 } });
      body += doc.text(name, { f: 'medium', size: 42, x: -1, y: 86, cls: 'i' });
      const zh = wrap(f.zh, 'sans', 18.5, 540);
      zh.forEach((line, k) => { body += doc.text(line, { size: 18.5, x: 0, y: 124 + k * 28, cls: 'm' }); });
      const y = 124 + (zh.length - 1) * 28 + 46;
      body += meta(doc, f.repo, { x: 0, y, size: 16 });
      body += '</g>';
      const art = editorWindow(doc, { x: 606, y: 12, s: 1 });
      body += art.body;
      return doc.svg({ w: W, h: Math.max(192, y + 14), label: `${name}: ${f.zh.replace('\n', '')}`, body, variant, css: art.css });
    }
    const art = editorWindow(doc, { x: 1, y: 4, s: 0.8 });
    let body = art.body;
    let y = 4 + 164 * 0.8 + 38;
    body += doc.text(f.kicker, { f: 'mono', size: 12, x: 0, y, cls: 'a', ls: 1.4, decode: { at: 0.6, step: 0.045 } });
    y += 46;
    body += doc.text(name, { f: 'medium', size: 38, x: -1, y, cls: 'i' });
    y += 38;
    const zh = wrap(f.zh, 'sans', 18, N - 4);
    zh.forEach((line, k) => { body += doc.text(line, { size: 18, x: 0, y: y + k * 28, cls: 'm' }); });
    y += (zh.length - 1) * 28 + 42;
    body += meta(doc, f.repo, { x: 0, y, size: 16 });
    return doc.svg({ w: N, h: y + 14, label: `${name}: ${f.zh.replace('\n', '')}`, body, variant, css: art.css });
  });
}

// ---------------------------------------------------------------- work rows
function work(w) {
  emit(`work-${short(w.repo).toLowerCase()}`, ({ variant, wide }) => {
    const doc = new Doc();
    const name = short(w.repo);
    const r = repo(w.repo);
    if (wide) {
      let body = '<g class="in">';
      body += doc.text(name, { f: 'medium', size: 22, x: 0, y: 34, cls: 'i' });
      body += doc.text(w.kicker, { f: 'mono', size: 12, x: measure(name, 'medium', 22) + 14, y: 33, cls: 'a', ls: 1.2, decode: { at: 0.8, step: 0.045 } });
      body += doc.text(w.zh, { size: 17, x: 0, y: 66, cls: 'm' });
      body += starCell(doc, r, { x: W, y: 34, size: 18, subSize: 13 });
      body += '</g>';
      body += `<path class="sh" d="M0 87.5H${W}" stroke-width="1"/>`;
      return doc.svg({ w: W, h: 88, label: `${name}: ${w.zh}`, body, variant });
    }
    let body = doc.text(name, { f: 'medium', size: 21, x: 0, y: 31, cls: 'i' });
    body += starCell(doc, r, { x: N, y: 31, size: 17 });
    body += doc.text(w.kicker, { f: 'mono', size: 12, x: 0, y: 56, cls: 'a', ls: 1.2, decode: { at: 0.8, step: 0.045 } });
    let y = 86;
    const zh = wrap(w.zh, 'sans', 17.5, N);
    zh.forEach((line, k) => { body += doc.text(line, { size: 17.5, x: 0, y: y + k * 27, cls: 'm' }); });
    y += (zh.length - 1) * 27 + 22;
    body += `<path class="sh" d="M0 ${y + 0.5}H${N}" stroke-width="1"/>`;
    return doc.svg({ w: N, h: y + 1, label: `${name}: ${w.zh}`, body, variant });
  });
}

// ---------------------------------------------------------------- contributions upstream
// Projects owned by someone else that this profile has filed issues or pull requests on.
// The count comes from data/stats.json, so a row only ever says what GitHub records.
const upstream = (full) => stats.upstream?.[full] ?? { issues: 0, prs: 0 };
const upstreamCount = (full) => upstream(full).issues + upstream(full).prs;

function contrib(c) {
  const slug = short(c.repo).toLowerCase();
  emit(`contrib-${slug}`, ({ variant, wide }) => {
    const doc = new Doc();
    const [owner, name] = c.repo.split('/');
    const r = repo(c.repo);
    const u = upstream(c.repo);
    const role = [u.issues ? `${u.issues} 条 issue` : null, u.prs ? `${u.prs} 个 PR` : null].filter(Boolean).join(' · ');
    if (wide) {
      let body = '<g class="in">';
      body += doc.text(`${owner}/`, { f: 'mono', size: 13, x: 0, y: 33, cls: 'f' });
      let x = measure(`${owner}/`, 'mono', 13) + 3;
      body += doc.text(name, { f: 'medium', size: 21, x, y: 34, cls: 'i' });
      x += measure(name, 'medium', 21) + 14;
      body += doc.text(role, { size: 14, x, y: 33, cls: 'a' });
      body += doc.text(c.zh, { size: 17, x: 0, y: 66, cls: 'm' });
      body += starCell(doc, r, { x: W, y: 34, size: 18, sub: r.language ?? '', subSize: 13 });
      body += '</g>';
      body += `<path class="sh" d="M0 87.5H${W}" stroke-width="1"/>`;
      return doc.svg({ w: W, h: 88, label: `${c.repo}: ${c.zh} (${role})`, body, variant });
    }
    let body = doc.text(name, { f: 'medium', size: 20, x: 0, y: 31, cls: 'i' });
    body += starCell(doc, r, { x: N, y: 31, size: 17 });
    body += doc.text(`${owner}/`, { f: 'mono', size: 12.5, x: 0, y: 56, cls: 'f' });
    body += doc.text(role, { size: 14, x: measure(`${owner}/`, 'mono', 12.5) + 10, y: 56, cls: 'a' });
    let y = 86;
    const zh = wrap(c.zh, 'sans', 17, N);
    zh.forEach((line, k) => { body += doc.text(line, { size: 17, x: 0, y: y + k * 26, cls: 'm' }); });
    y += (zh.length - 1) * 26 + 22;
    body += `<path class="sh" d="M0 ${y + 0.5}H${N}" stroke-width="1"/>`;
    return doc.svg({ w: N, h: y + 1, label: `${c.repo}: ${c.zh} (${role})`, body, variant });
  });
}

// ---------------------------------------------------------------- chips: one-line totals
const CHIP_H = 36;
function chip(name, draw) {
  for (const variant of ['light', 'dark']) files.set(`chip-${name}-${variant}.svg`, draw(variant));
}
function textChip(slug, text) {
  chip(slug, (variant) => {
    const doc = new Doc();
    const w = Math.ceil(measure(text, 'mono', 14) + 32);
    let body = `<rect class="ss" x=".5" y=".5" width="${w - 1}" height="${CHIP_H - 1}" rx="${(CHIP_H - 1) / 2}" fill="none" stroke-width="1"/>`;
    body += doc.text(text, { f: 'mono', size: 14, x: 16, y: 23, cls: 'a' });
    return doc.svg({ w, h: CHIP_H, label: text, body, variant });
  });
  return slug;
}

// ---------------------------------------------------------------- stack: the toolkit as tags
const LINK_H = 34;
const linkSlug = (href) => (href.startsWith('mailto:') ? 'mail' : new URL(href).hostname.split('.')[0]);

function linkChip(slug, text) {
  for (const variant of ['light', 'dark']) {
    files.set(`link-${slug}-${variant}.svg`, (() => {
      const doc = new Doc();
      const w = Math.ceil(measure(text, 'mono', 13.5)) + 32;
      let body = `<rect class="p ss" x=".5" y=".5" width="${w - 1}" height="${LINK_H - 1}" rx="${(LINK_H - 1) / 2}" stroke-width="1"/>`;
      body += doc.text(text, { f: 'mono', size: 13.5, x: 16, y: 22, cls: 'a' });
      return doc.svg({ w, h: LINK_H, label: text, body, variant });
    })());
  }
}

// ---------------------------------------------------------------- the year, as a terrain profile
function year(section) {
  const days = stats.days;
  const n = days.length;
  const counts = days.map((d) => d[1]);
  const avg = counts.map((_, k) => {
    let s = 0; let c = 0;
    for (let j = k - 3; j <= k + 3; j += 1) if (j >= 0 && j < n) { s += counts[j]; c += 1; }
    return s / c;
  });
  const top = Math.max(...avg, 1);
  const peakAt = avg.indexOf(Math.max(...avg));
  const peakWeek = counts.slice(Math.max(0, peakAt - 3), peakAt + 4).reduce((a, b) => a + b, 0);
  let streak = 0; let run = 0;
  for (const c of counts) { run = c > 0 ? run + 1 : 0; streak = Math.max(streak, run); }
  const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

  emit(`year`, ({ variant, wide }) => {
    const doc = new Doc();
    const w = wide ? W : N;
    const totalSize = wide ? 46 : 42;
    const base = wide ? 180 : 196;
    const height = wide ? 88 : 80;
    const X = (k) => (k / (n - 1)) * (w - 2) + 1;
    const Y = (v) => base - (Math.sqrt(v / top)) * height;
    let body = '<g class="in">';
    const total = fmt(stats.contributions);
    body += doc.odometer(total, { f: 'light', size: totalSize, x: -1, y: 50, cls: 'i', at: 0.5 });
    body += doc.text(section.total, { size: 17, x: measure(total, 'light', totalSize) + 10, y: 49, cls: 'm' });
    const streakText = section.streak.replace('{n}', streak);
    if (wide) body += doc.text(streakText, { size: 16, x: w, y: 48, cls: 'm', anchor: 'end' });
    else body += doc.text(streakText, { size: 15.5, x: 0, y: 80, cls: 'm' });
    body += '</g>';
    // hachures, every other day, then the ridge line
    let hatch = '';
    for (let k = 0; k < n; k += 2) {
      const y = Y(avg[k]);
      if (base - y > 0.6) hatch += `M${Math.round(X(k) * 10) / 10} ${base}V${Math.round(y * 10) / 10}`;
    }
    body += `<path class="st grow" d="${hatch}" stroke-width="${wide ? 1.1 : 0.8}"/>`;
    const ridge = smooth(avg.map((v, k) => [X(k), Y(v)]).filter((_, k) => k % 2 === 0 || k === n - 1));
    body += `<path class="sa draw" pathLength="1" d="${ridge}" fill="none" stroke-width="1.6" stroke-linejoin="round"/>`;
    // A bright run that keeps travelling along the ridge.
    body += `<path class="sa run" pathLength="1" d="${ridge}" fill="none" stroke-width="3.4" stroke-linecap="round" opacity=".9"/>`;
    body += `<path class="sh" d="M0 ${base + 0.5}H${w}" stroke-width="1"/>`;
    const monthSize = wide ? 11.5 : 11;
    days.forEach(([date], k) => {
      if (!date.endsWith('-01')) return;
      const m = +date.slice(5, 7) - 1;
      body += `<path class="sf" d="M${Math.round(X(k))} ${base}v5" stroke-width="1"/>`;
      if ((wide || m % 2 === 0) && X(k) + 4 + measure(MONTHS[m], 'mono', monthSize, 0.6) < w) {
        body += doc.text(MONTHS[m], { f: 'mono', size: monthSize, x: X(k) + 4, y: base + 20, cls: 'f', ls: 0.6 });
      }
    });
    // the summit of the year
    const px = X(peakAt); const py = Y(avg[peakAt]);
    body += tri(px, py - 8, 'a', 5);
    const note = `${section.peak} · ${peakWeek}`;
    const nw = measure(note, 'sans', 14.5);
    const nx = px + 12 + nw > w ? px - 12 - nw : px + 12;
    body += doc.text(note, { size: 14.5, x: nx, y: py - 4, cls: 'm' });
    const css = '@keyframes run{from{stroke-dashoffset:.04}to{stroke-dashoffset:-1}}'
      + '.run{stroke-dasharray:.035 2;stroke-dashoffset:.04;animation:run 6s cubic-bezier(.45,0,.55,1) 2.6s infinite}';
    return doc.svg({ w, h: base + 30, label: `${stats.contributions} ${section.total}`, body, variant, css });
  });
}

// ---------------------------------------------------------------- footer
emit('footer', ({ variant, wide }) => {
  const doc = new Doc();
  const w = wide ? W : N;
  const text = `${config.footer} · ${today.slice(0, 4)}`;
  const size = wide ? 13 : 12;
  const tw = measure(text, 'mono', size, 1.4);
  const gap = tw / 2 + 20;
  const wave = (from, to) => {
    const pts = [];
    for (let x = from; x <= to; x += 6) pts.push([x, 24 + Math.sin(x / 19) * 2.4 * Math.min(1, (Math.min(x - from, to - x) / 60))]);
    return smooth(pts);
  };
  const waves = `${wave(0, w / 2 - gap)}${wave(w / 2 + gap, w)}`;
  let body = `<path class="sh" fill="none" stroke-width="1" d="${waves}"/>`;
  body += `<path class="sa flow" fill="none" stroke-width="1" stroke-dasharray="4 8" opacity=".45" d="${waves}"/>`;
  body += doc.text(text, { f: 'mono', size, x: w / 2, y: 28.5, cls: 'f', anchor: 'middle', ls: 1.4 });
  return doc.svg({ w, h: 44, label: text, body, variant });
});

// ---------------------------------------------------------------- README
const readme = [];
let base = './assets/';
if (pin) {
  const given = pinArg.includes('=') ? pinArg.slice(pinArg.indexOf('=') + 1) : '';
  const sha = given || execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  base = `https://raw.githubusercontent.com/${config.user}/${config.user}/${sha}/assets/`;
}
const picture = (name, alt, { narrow = true, height } = {}) => {
  const size = height ? `height="${height}"` : 'width="100%"';
  const sources = (narrow ? `<source media="(max-width: 600px)" srcset="${base}${name}-narrow.svg">` : '')
    + `<source media="(prefers-color-scheme: dark)" srcset="${base}${name}-dark.svg">`;
  return `<picture>${sources}<img src="${base}${name}-light.svg" alt="${esc(alt)}" ${size}></picture>`;
};
const link = (href, inner) => `<a href="${esc(href)}">${inner}</a>`;
const gh = (full) => `https://github.com/${full}`;

readme.push('<!-- Generated by scripts/render.mjs from data/config.json. Edit the config, not this file. -->');
readme.push('');
readme.push(`<p>\n  ${picture('hero', `${config.name} · ${config.user} — ${config.taglineZh.replace('\n', '')} ${config.taglineEn}`)}\n</p>`);

for (const section of config.sections) {
  readme.push('');
  const heading = `  ${picture(`label-${section.id}`, `${section.zh} · ${section.en}`)}`;
  if (section.featured) {
    const f = section.featured;
    const works = section.works ?? [];
    const total = [f, ...works].reduce((sum, w) => sum + repo(w.repo).stars, 0);
    label(section, total);
    featured(section);
    const slug = short(f.repo).toLowerCase();
    const rows = works.map((w) => {
      work(w);
      return `  ${link(gh(w.repo), picture(`work-${short(w.repo).toLowerCase()}`, `${short(w.repo)}: ${w.zh} ${w.en}`))}`;
    });
    readme.push(['<p>', heading, `  ${link(gh(f.repo), picture(`featured-${slug}`, `${short(f.repo)}: ${f.zh.replace('\n', '')} ${f.en}`))}`, ...rows, '</p>'].join('\n'));
  } else if (section.works) {
    label(section);
    const rows = section.works.map((w) => {
      work(w);
      return `  ${link(gh(w.repo), picture(`work-${short(w.repo).toLowerCase()}`, `${short(w.repo)}: ${w.zh} ${w.en}`))}`;
    });
    readme.push(['<p>', heading, ...rows, '</p>'].join('\n'));
  } else if (section.repos) {
    // Rows only for projects that GitHub records an issue or PR on; the chips below count
    // everything upstream, not just what fits here.
    const shown = section.repos.filter((c) => upstreamCount(c.repo) > 0);
    label(section);
    const rows = shown.map((c) => {
      contrib(c);
      const filed = `${gh(c.repo)}/issues?q=${encodeURIComponent(`author:${config.user}`)}`;
      return `  ${link(filed, picture(`contrib-${short(c.repo).toLowerCase()}`, `${c.repo}: ${c.zh} ${c.en}`))}`;
    });
    readme.push(['<p>', heading, ...rows, '</p>'].join('\n'));
    const search = (kind, type) => `https://github.com/search?q=${encodeURIComponent(`author:${config.user} -user:${config.user} is:${kind}`)}&type=${type}`;
    const chips = [];
    if (stats.upstreamIssues) {
      const text = `${stats.upstreamIssues} ${section.chips.issues}`;
      chips.push(`  ${link(search('issue', 'issues'), picture(`chip-${textChip('issues', text)}`, text, { narrow: false, height: CHIP_H }))}`);
    }
    if (stats.upstreamPrs) {
      const text = `${stats.upstreamPrs} ${section.chips.prs}`;
      chips.push(`  ${link(search('pr', 'pullrequests'), picture(`chip-${textChip('prs', text)}`, text, { narrow: false, height: CHIP_H }))}`);
    }
    if (chips.length) readme.push(['<p>', ...chips, '</p>'].join('\n'));
  } else if (section.links) {
    label(section);
    const rows = section.links.map((l) => {
      const slug = linkSlug(l.href);
      linkChip(slug, l.label);
      return `  ${link(l.href, picture(`link-${slug}`, l.label, { narrow: false, height: LINK_H }))}`;
    });
    readme.push(['<p>', heading, ...rows, '</p>'].join('\n'));
  } else if (section.id === 'year') {
    label(section);
    year(section);
    readme.push(['<p>', heading, `  ${picture('year', `${stats.contributions} ${section.total}`)}`, '</p>'].join('\n'));
  }
}
readme.push('');
readme.push(['<p>', `  ${picture('footer', config.footer)}`, '</p>'].join('\n'));

// ---------------------------------------------------------------- write
const assets = new URL('assets/', root);
await rm(assets, { recursive: true, force: true });
await mkdir(assets, { recursive: true });
let bytes = 0;
for (const [name, svg] of files) {
  await writeFile(new URL(name, assets), svg);
  bytes += svg.length;
}
await writeFile(new URL('README.md', root), `${readme.join('\n')}\n`);
console.log(`render: ${files.size} SVGs (${Math.round(bytes / 1024)} KB)${pin ? ', README pinned' : ''}`);
