/* Script importers: .txt, .docx (Office Open XML), .doc (Word 97-2003 binary).
   No libraries: .docx is unzipped with the browser's DecompressionStream,
   .doc is read through its Compound File container and Word piece table. */
'use strict';

const Importers = (() => {

  async function importFile(file) {
    const name = file.name.toLowerCase();
    const buf = await file.arrayBuffer();
    const u8 = new Uint8Array(buf);
    // Sniff by content first; extensions lie (e.g. .doc files that are really .docx or RTF).
    if (u8[0] === 0x50 && u8[1] === 0x4B) return tidy(await readDocx(buf));
    if (u8[0] === 0xD0 && u8[1] === 0xCF && u8[2] === 0x11 && u8[3] === 0xE0) return tidy(readDoc(buf));
    const head = new TextDecoder().decode(u8.subarray(0, 6));
    if (head.startsWith('{\\rtf')) return tidy(readRtf(new TextDecoder('windows-1252').decode(u8)));
    if (/\.docx?$/.test(name)) throw new Error('This .doc file is in a format Cue cannot read. Save it as .docx or .txt and try again.');
    return tidy(decodeText(u8));
  }

  function decodeText(u8) {
    if (u8[0] === 0xFF && u8[1] === 0xFE) return new TextDecoder('utf-16le').decode(u8.subarray(2));
    if (u8[0] === 0xFE && u8[1] === 0xFF) return new TextDecoder('utf-16be').decode(u8.subarray(2));
    try { return new TextDecoder('utf-8', { fatal: true }).decode(u8); }
    catch { return new TextDecoder('windows-1252').decode(u8); }
  }

  function tidy(t) {
    return t.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  /* ---------------- .docx ---------------- */
  async function unzipEntry(buf, wanted) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf);
    let eocd = -1;
    for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65558); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('This file is not a valid .docx document.');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const td = new TextDecoder();
    for (let i = 0; i < count; i++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const off = dv.getUint32(p + 42, true);
      const name = td.decode(u8.subarray(p + 46, p + 46 + nlen));
      if (name === wanted) {
        const start = off + 30 + dv.getUint16(off + 26, true) + dv.getUint16(off + 28, true);
        const data = u8.subarray(start, start + csize);
        if (method === 0) return data;
        if (method === 8) {
          if (typeof DecompressionStream === 'undefined') throw new Error('This browser is too old to open .docx files. Save the script as .txt instead.');
          const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
          return new Uint8Array(await new Response(stream).arrayBuffer());
        }
        throw new Error('Unsupported compression in .docx file.');
      }
      p += 46 + nlen + xlen + clen;
    }
    throw new Error('No document text found in this .docx file.');
  }

  async function readDocx(buf) {
    const xml = new TextDecoder().decode(await unzipEntry(buf, 'word/document.xml'));
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    const body = doc.getElementsByTagNameNS('*', 'body')[0] || doc.documentElement;
    const paras = [];
    let cur = null;
    const SKIP = new Set(['pPr', 'rPr', 'delText', 'instrText', 'Fallback', 'footnoteReference', 'sectPr']);
    (function walk(node) {
      for (const c of node.children) {
        const ln = c.localName;
        if (SKIP.has(ln)) continue;
        if (ln === 'p') { const prev = cur; cur = []; walk(c); paras.push(cur.join('')); cur = prev; }
        else if (ln === 't') { if (cur) cur.push(c.textContent); }
        else if (ln === 'tab') { if (cur) cur.push('\t'); }
        else if (ln === 'br' || ln === 'cr') { if (cur) cur.push('\n'); }
        else if (ln === 'noBreakHyphen') { if (cur) cur.push('-'); }
        else walk(c);
      }
    })(body);
    return paras.join('\n');
  }

  /* ---------------- .doc (Word 97-2003) ---------------- */
  function readDoc(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf);
    const END = 0xFFFFFFFA;
    const ss = 1 << dv.getUint16(30, true);
    const mss = 1 << dv.getUint16(32, true);
    const nFat = dv.getUint32(44, true);
    const dirStart = dv.getUint32(48, true);
    const cutoff = dv.getUint32(56, true);
    const mfStart = dv.getUint32(60, true), nMf = dv.getUint32(64, true);
    let difSec = dv.getUint32(68, true); const nDif = dv.getUint32(72, true);
    const secOff = s => (s + 1) * ss;

    const fatSecs = [];
    for (let i = 0; i < 109 && fatSecs.length < nFat; i++) fatSecs.push(dv.getUint32(76 + i * 4, true));
    for (let k = 0; k < nDif && fatSecs.length < nFat && difSec < END; k++) {
      const o = secOff(difSec);
      for (let i = 0; i < ss / 4 - 1 && fatSecs.length < nFat; i++) fatSecs.push(dv.getUint32(o + i * 4, true));
      difSec = dv.getUint32(o + ss - 4, true);
    }
    const fat = [];
    for (const s of fatSecs) { const o = secOff(s); for (let i = 0; i < ss / 4; i++) fat.push(dv.getUint32(o + i * 4, true)); }

    const chain = (s, table) => { const r = []; while (s < END && r.length < 2e6) { r.push(s); s = table[s]; } return r; };
    const readChain = s => {
      const secs = chain(s, fat), out = new Uint8Array(secs.length * ss);
      secs.forEach((x, i) => out.set(u8.subarray(secOff(x), secOff(x) + ss), i * ss));
      return out;
    };

    const dir = readChain(dirStart), ddv = new DataView(dir.buffer);
    const entries = [];
    for (let o = 0; o + 128 <= dir.length; o += 128) {
      const nl = ddv.getUint16(o + 64, true);
      let name = '';
      for (let i = 0; i + 2 < nl; i += 2) name += String.fromCharCode(ddv.getUint16(o + i, true));
      entries.push({ name, type: dir[o + 66], start: ddv.getUint32(o + 116, true), size: ddv.getUint32(o + 120, true) });
    }
    const miniStream = readChain(entries[0].start);
    const minifat = [];
    if (nMf) { const m = readChain(mfStart), mdv = new DataView(m.buffer); for (let i = 0; i < m.length / 4; i++) minifat.push(mdv.getUint32(i * 4, true)); }
    const getStream = name => {
      const e = entries.find(x => x.name === name && x.type === 2);
      if (!e) return null;
      if (e.size < cutoff) {
        const secs = chain(e.start, minifat), out = new Uint8Array(secs.length * mss);
        secs.forEach((x, i) => out.set(miniStream.subarray(x * mss, (x + 1) * mss), i * mss));
        return out.subarray(0, e.size);
      }
      return readChain(e.start).subarray(0, e.size);
    };

    const wd = getStream('WordDocument');
    if (!wd) throw new Error('This file has no Word document inside it.');
    const wdv = new DataView(wd.buffer, wd.byteOffset, wd.byteLength);
    if (wdv.getUint16(0, true) !== 0xA5EC) throw new Error('This Word file is too old to read. Save it as .docx or .txt.');
    const flags = wdv.getUint16(10, true);
    if (flags & 0x0100) throw new Error('This Word file is password-protected.');
    const table = getStream(flags & 0x0200 ? '1Table' : '0Table');
    if (!table) throw new Error('Could not find the text table in this Word file.');

    // FIB: base(32) | csw | fibRgW | cslw | fibRgLw | cbRgFcLcb | fibRgFcLcb
    let p = 32;
    const csw = wdv.getUint16(p, true); p += 2 + csw * 2;
    const cslw = wdv.getUint16(p, true); const lw = p + 2; p += 2 + cslw * 4;
    const ccpText = wdv.getInt32(lw + 12, true);
    const fcl = p + 2;
    const fcClx = wdv.getUint32(fcl + 33 * 8, true);

    const tdv = new DataView(table.buffer, table.byteOffset, table.byteLength);
    let q = fcClx;
    while (table[q] === 1) q += 3 + tdv.getInt16(q + 1, true);
    if (table[q] !== 2) throw new Error('Could not read the text layout of this Word file.');
    const lcb = tdv.getUint32(q + 1, true); q += 5;
    const n = (lcb - 4) / 12;
    const cps = [];
    for (let i = 0; i <= n; i++) cps.push(tdv.getUint32(q + i * 4, true));
    const pcd = q + (n + 1) * 4;
    const d8 = new TextDecoder('windows-1252'), d16 = new TextDecoder('utf-16le');
    let raw = '';
    for (let i = 0; i < n && raw.length < ccpText; i++) {
      let fc = tdv.getUint32(pcd + i * 8 + 2, true);
      const cnt = cps[i + 1] - cps[i];
      if (fc & 0x40000000) { fc = (fc & 0x3FFFFFFF) / 2; raw += d8.decode(wd.subarray(fc, fc + cnt)); }
      else raw += d16.decode(wd.subarray(fc, fc + cnt * 2));
    }
    raw = raw.slice(0, ccpText);

    // Strip field codes (keep displayed results), map Word control characters.
    let out = '';
    const stack = [];
    for (const ch of raw) {
      const c = ch.charCodeAt(0);
      if (c === 0x13) { stack.push('code'); continue; }
      if (c === 0x14) { if (stack.length) stack[stack.length - 1] = 'result'; continue; }
      if (c === 0x15) { stack.pop(); continue; }
      if (stack.includes('code')) continue;
      if (c === 0x0D || c === 0x0B || c === 0x0C) out += '\n';
      else if (c === 0x07) out += '\t';
      else if (c === 0x1E) out += '-';
      else if (c === 0x09 || c >= 0x20) out += ch;
    }
    return out;
  }

  /* ---------------- .rtf (some ".doc" files are really RTF) ---------------- */
  function readRtf(s) {
    let out = '', depth = 0; const skipAt = [];
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === '{') { depth++; if (s.startsWith('{\\*', i) || /^\{\\(fonttbl|colortbl|stylesheet|info|pict|header|footer)/.test(s.slice(i, i + 12))) skipAt.push(depth); continue; }
      if (c === '}') { if (skipAt[skipAt.length - 1] === depth) skipAt.pop(); depth--; continue; }
      const skipping = skipAt.length > 0;
      if (c === '\\') {
        const m = /^\\([a-z]+)(-?\d+)? ?|^\\'([0-9a-f]{2})|^\\(.)/i.exec(s.slice(i, i + 40));
        if (!m) continue;
        i += m[0].length - 1;
        if (skipping) continue;
        if (m[3]) out += new TextDecoder('windows-1252').decode(new Uint8Array([parseInt(m[3], 16)]));
        else if (m[4]) out += m[4] === '~' ? ' ' : (m[4] === '\n' || m[4] === '\r') ? '\n' : m[4];
        else if (m[1] === 'par' || m[1] === 'line') out += '\n';
        else if (m[1] === 'tab') out += '\t';
        else if (m[1] === 'u' && m[2]) {
          out += String.fromCharCode((+m[2] + 65536) % 65536);
          i += s.startsWith("\\'", i + 1) ? 4 : (s[i + 1] && s[i + 1] !== '\\' && s[i + 1] !== '{' && s[i + 1] !== '}' ? 1 : 0); // skip ANSI fallback
        }
        continue;
      }
      if (c === '\r' || c === '\n') continue;
      if (!skipping) out += c;
    }
    return out;
  }

  return { importFile };
})();
