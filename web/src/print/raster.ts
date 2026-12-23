/**
 * A print document drawn as dots (batch 84).
 *
 * Few thermal printers join Arabic letters or order them right to left, and each
 * wants its own code page. So the till draws the paper itself, in the app's own
 * face, and sends an image: every ESC/POS printer prints `GS v 0` the same.
 */
import { EscPosBuilder, type Align } from './escpos';
import type { PrintDocument } from './document';

/** Dots across the printable width, at 203 dots an inch. */
export const PAPER_DOTS = { 80: 576, 58: 384 } as const;

export type Mark =
  | { text: string; x: number; y: number; align: Align; size: number; bold: boolean }
  | { rule: true; y: number };

/** Text width in dots, for a size and a weight. */
export type Measure = (text: string, size: number, bold: boolean) => number;

const TEXT = 28;
const BIG = 44;
const TOTAL = 32;
const GAP = 16;
/** Rows an image band carries: small printers hold only so much at a time. */
const BAND = 128;

const lineHeight = (size: number) => Math.round(size * 1.5);

/** Lines no wider than `width`; a word wider than that on its own is cut. */
function wrap(text: string, width: number, fits: (line: string) => boolean): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const longer = line ? `${line} ${word}` : word;
    if (fits(longer)) {
      line = longer;
      continue;
    }
    if (line) lines.push(line);
    line = '';
    for (const letter of word) {
      if (line && !fits(line + letter)) {
        lines.push(line);
        line = '';
      }
      line += letter;
    }
  }
  lines.push(line);
  return lines;
}

/** Where everything goes, as pure arithmetic: `y` is a line's top. */
export function layout(doc: PrintDocument, width: number, measure: Measure): { marks: Mark[]; height: number } {
  const marks: Mark[] = [];
  const start: Align = doc.dir === 'rtl' ? 'right' : 'left';
  const end: Align = doc.dir === 'rtl' ? 'left' : 'right';
  const at = (align: Align) => (align === 'center' ? width / 2 : align === 'right' ? width : 0);
  let y = 0;

  const write = (text: string, align: Align, size: number, bold: boolean, room = width) => {
    for (const line of wrap(text, room, (part) => measure(part, size, bold) <= room)) {
      if (line) marks.push({ text: line, x: at(align), y, align, size, bold });
      y += lineHeight(size);
    }
  };

  for (const block of doc.blocks) {
    if (block.kind === 'text') {
      const big = (block.size ?? 1) > 1;
      write(block.text, block.align ?? start, big ? BIG : TEXT, big || Boolean(block.bold));
    } else if (block.kind === 'row') {
      const bold = Boolean(block.bold);
      const size = bold ? TOTAL : TEXT;
      const top = y;
      const taken = measure(block.secondary, size, bold);
      write(block.primary, start, size, bold, Math.max(width - taken - GAP, width / 3));
      marks.push({ text: block.secondary, x: at(end), y: top, align: end, size, bold });
    } else if (block.kind === 'divider') {
      marks.push({ rule: true, y: y + 10 });
      y += 20;
    } else if (block.kind === 'feed') {
      y += block.lines * lineHeight(TEXT);
    }
  }
  return { marks, height: Math.max(y, 1) };
}

/** `GS v 0`: rows of dots, eight to a byte, a dark pixel a one. */
export function rasterBytes(pixels: Uint8ClampedArray, width: number, height: number, band = BAND): Uint8Array {
  const across = Math.ceil(width / 8);
  const bands = Math.ceil(height / band);
  const out = new Uint8Array(bands * 8 + across * height);
  let next = 0;
  for (let top = 0; top < height; top += band) {
    const rows = Math.min(band, height - top);
    out.set([0x1d, 0x76, 0x30, 0, across & 0xff, across >> 8, rows & 0xff, rows >> 8], next);
    next += 8;
    for (let row = top; row < top + rows; row += 1) {
      for (let x = 0; x < width; x += 1) {
        const from = (row * width + x) * 4;
        const light = pixels[from] * 0.3 + pixels[from + 1] * 0.59 + pixels[from + 2] * 0.11;
        if (light < 150) out[next + (x >> 3)] |= 0x80 >> (x & 7);
      }
      next += across;
    }
  }
  return out;
}

/** The whole job: reset, the paper as an image, and the cut. */
export async function drawDocument(doc: PrintDocument, width: number): Promise<Uint8Array> {
  const family = getComputedStyle(document.body).fontFamily;
  const font = (size: number, bold: boolean) => `${bold ? 700 : 500} ${size}px ${family}`;
  const words = doc.blocks.map((block) => ('text' in block ? block.text : 'primary' in block ? block.primary : '')).join(' ');
  // A canvas does not wait for a face still being fetched; it draws in another.
  // Offline and never fetched, the device's own Arabic is still readable.
  await Promise.all([true, false].map((bold) => document.fonts.load(font(TEXT, bold), words).catch(() => [])));

  const canvas = document.createElement('canvas');
  const ink = canvas.getContext('2d', { willReadFrequently: true });
  if (!ink) throw new Error('no canvas to draw the paper on');
  const { marks, height } = layout(doc, width, (text, size, bold) => {
    ink.font = font(size, bold);
    return ink.measureText(text).width;
  });
  canvas.width = width;
  canvas.height = height;
  // The size of a canvas resets it, so every setting comes after.
  ink.fillStyle = 'white';
  ink.fillRect(0, 0, width, height);
  ink.fillStyle = 'black';
  ink.direction = doc.dir;
  ink.textBaseline = 'middle';
  for (const mark of marks) {
    if ('rule' in mark) {
      for (let x = 0; x < width; x += 12) ink.fillRect(x, mark.y, 7, 2);
      continue;
    }
    ink.font = font(mark.size, mark.bold);
    ink.textAlign = mark.align;
    ink.fillText(mark.text, mark.x, mark.y + lineHeight(mark.size) / 2);
  }
  const job = new EscPosBuilder().init().build();
  const image = rasterBytes(ink.getImageData(0, 0, width, height).data, width, height);
  const cut = new EscPosBuilder().cut().build();
  const all = new Uint8Array(job.length + image.length + cut.length);
  all.set(job);
  all.set(image, job.length);
  all.set(cut, job.length + image.length);
  return all;
}
