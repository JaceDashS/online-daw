#!/usr/bin/env node
// Convert the bundled instrument samples to mono Ogg Opus 64 kbps.
//
// Usage: node scripts/convert-samples-to-opus.mjs [--keep-originals]
//
// - Converts every .flac/.wav under SAMPLE_DIRS to .ogg (Opus, mono, 64 kbps) with ffmpeg.
// - Rewrites `sample=` paths in the SFZ files from .flac/.wav to .ogg and rescales
//   loop_start/loop_end from the source sample rate to Opus' 48 kHz.
// - Deletes the originals unless --keep-originals is given.
// - Reruns rebuild outputs whose sources remain and never rescale a rewritten region.
// Requires ffmpeg and ffprobe with libopus on PATH.

import { execFileSync } from 'node:child_process';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync,
  rmSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

const SAMPLE_DIRS = [
  'public/samples/pianos/UprightPianoKW-small-bright-SFZ+FLAC-20190703',
  'public/samples/drums/FreePatsGM-SFZ+FLAC-20221026',
];
const OPUS_RATE = 48000;
const BITRATE = '64k';
const ORIGINAL_EXT = /\.(flac|wav)$/i;
const HEADER = /(?=^[ \t]*<(?:region|group|global|control)>)/m;
const keepOriginals = process.argv.includes('--keep-originals');

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

function sampleRateOf(path) {
  const out = execFileSync('ffprobe', [
    '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=sample_rate',
    '-of', 'default=nw=1:nk=1', path,
  ]).toString().trim();
  const rate = Number(out);
  if (!Number.isInteger(rate) || rate <= 0) throw new Error(`Invalid sample rate: ${path}`);
  return rate;
}

// Rewrite one header block (region/group/...) of an SFZ file.
function rewriteBlock(block, sfz, rateByOutput) {
  const match = /^([ \t]*sample=)([^\r\n]+?)([ \t]*)$/m.exec(block);
  if (!match) return block;
  const [, prefix, rel, trailing] = match;
  const output = rel.replace(ORIGINAL_EXT, '.ogg');
  const path = join(dirname(sfz), output);
  if (!existsSync(path)) throw new Error(`Missing sample ${rel} in ${sfz}`);
  if (output === rel) return block;

  // Four bundled drum SFZ entries say FLAC but the actual files are WAV.
  const rate = rateByOutput.get(path);
  if (!rate) throw new Error(`Missing original sample rate for ${rel} in ${sfz}`);
  return block.replace(match[0], () => prefix + output + trailing)
    .replace(/\b(loop_start|loop_end)=(\d+)/g,
      (_, key, value) => `${key}=${Math.round((Number(value) * OPUS_RATE) / rate)}`);
}

let before = 0;
let after = 0;

// Stage on the project volume, outside public so an interrupted write cannot ship.
mkdirSync('tmp', { recursive: true });
const stage = mkdtempSync(join('tmp', 'convert-opus-'));
try {
  const files = SAMPLE_DIRS.flatMap(walk);
  const rateByOutput = new Map();
  const originals = files.filter((p) => ORIGINAL_EXT.test(p));
  for (const src of originals) {
    const dst = src.replace(ORIGINAL_EXT, '.ogg');
    if (rateByOutput.has(dst)) throw new Error(`Conflicting sources for ${dst}`);
    rateByOutput.set(dst, sampleRateOf(src));
    const temp = join(stage, 'sample.ogg');
    execFileSync('ffmpeg', [
      '-v', 'error', '-xerror', '-nostdin', '-i', src, '-map', '0:a:0',
      '-ac', '1', '-ar', String(OPUS_RATE), '-c:a', 'libopus', '-b:a', BITRATE,
      '-vbr', 'on', '-application', 'audio', temp,
    ]);
    renameSync(temp, dst);
    before += statSync(src).size;
    after += statSync(dst).size;
  }

  for (const sfz of files.filter((p) => p.endsWith('.sfz'))) {
    const text = readFileSync(sfz, 'utf8');
    const output = text.split(HEADER).map((block) => rewriteBlock(block, sfz, rateByOutput)).join('');
    if (output !== text) {
      const temp = join(stage, 'instrument.sfz');
      writeFileSync(temp, output);
      renameSync(temp, sfz);
    }
  }

  if (!keepOriginals) originals.forEach((src) => unlinkSync(src));
} finally {
  rmSync(stage, { recursive: true, force: true });
}

const mb = (n) => (n / 1e6).toFixed(2);
console.log(`Converted: ${mb(before)} MB -> ${mb(after)} MB`);
