/* Primordial proof primitives: SHA-256, canonical JSON, sorted-pair Merkle trees.
   Everything here mirrors what the FossilRecord / SpeciesRegistry contracts check on-chain
   (Solidity's sha256 precompile + the same leaf layouts). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PrimordialProof = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  const W = new Uint32Array(64);

  function sha256(msg) {
    const len = msg.length, bitLenHi = Math.floor(len / 0x20000000), bitLenLo = (len << 3) >>> 0;
    const total = ((len + 9 + 63) >> 6) << 6;
    const buf = new Uint8Array(total);
    buf.set(msg); buf[len] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(total - 8, bitLenHi); dv.setUint32(total - 4, bitLenLo);
    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a, h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    for (let off = 0; off < total; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4);
      for (let i = 16; i < 64; i++) {
        const a = W[i - 15], b = W[i - 2];
        const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
        const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
      h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
    }
    const out = new Uint8Array(32), ov = new DataView(out.buffer);
    [h0, h1, h2, h3, h4, h5, h6, h7].forEach((v, i) => ov.setUint32(i * 4, v >>> 0));
    return out;
  }

  const utf8 = s => new TextEncoder().encode(s);
  const hex = b => '0x' + Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  const unhex = s => { s = s.replace(/^0x/, ''); const o = new Uint8Array(s.length / 2); for (let i = 0; i < o.length; i++) o[i] = parseInt(s.substr(i * 2, 2), 16); return o; };
  const concat = (...parts) => { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; };
  const uint = (v, bytes) => { const o = new Uint8Array(bytes); for (let i = bytes - 1; i >= 0; i--) { o[i] = v & 255; v = Math.floor(v / 256); } return o; };
  const cmp = (a, b) => { for (let i = 0; i < 32; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; };

  // Canonical JSON: sorted keys, typed arrays as arrays, no whitespace. Number formatting is defined
  // by ECMAScript (shortest round-trip), so every engine produces the same bytes.
  function canon(v) {
    if (v === null || typeof v !== 'object') return JSON.stringify(v === undefined ? null : v);
    if (ArrayBuffer.isView(v)) v = Array.from(v);
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    return '{' + Object.keys(v).sort().filter(k => v[k] !== undefined && typeof v[k] !== 'function').map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',') + '}';
  }

  // OpenZeppelin-style Merkle tree (sorted pairs) using SHA-256, so Solidity verifies with sha256().
  const pair = (a, b) => cmp(a, b) <= 0 ? sha256(concat(a, b)) : sha256(concat(b, a));
  function merkleRoot(leaves) {
    if (!leaves.length) return new Uint8Array(32);
    let level = leaves.slice();
    while (level.length > 1) {
      const next = [];
      for (let i = 0; i < level.length; i += 2) next.push(i + 1 < level.length ? pair(level[i], level[i + 1]) : level[i]);
      level = next;
    }
    return level[0];
  }
  function merkleProof(leaves, index) {
    const proof = []; let level = leaves.slice(), i = index;
    while (level.length > 1) {
      const sib = i ^ 1;
      if (sib < level.length) proof.push(level[sib]);
      const next = [];
      for (let j = 0; j < level.length; j += 2) next.push(j + 1 < level.length ? pair(level[j], level[j + 1]) : level[j]);
      level = next; i >>= 1;
    }
    return proof;
  }
  function merkleVerify(leaf, proof, root) {
    let h = leaf; for (const p of proof) h = pair(h, p); return cmp(h, root) === 0;
  }

  // Leaf layouts (packed big-endian, identical to abi.encodePacked in the contracts).
  const genomeBytes = (g, traits) => Uint8Array.from(traits, k => Math.round(Math.max(0, Math.min(1, g[k])) * 255));
  // species leaf: 0x00 | uint16 day | uint32 id | uint32 parent | uint32 pop | bytes11 genome
  const speciesLeaf = (day, id, parent, pop, gb) => sha256(concat(Uint8Array.of(0), uint(day, 2), uint(id, 4), uint(parent, 4), uint(pop, 4), gb));
  // fossil leaf: 0x01 | uint32 id | uint32 parent | uint32 bornTick | uint32 diedTick | uint32 peak | bytes11 genome
  const fossilLeaf = (id, parent, born, died, peak, gb) => sha256(concat(Uint8Array.of(1), uint(id, 4), uint(parent, 4), uint(born, 4), uint(died, 4), uint(peak, 4), gb));

  // a captured creature (Field Season): what a specimen proves. by = the capturing wallet, or 'hunter:<n>'
  const captureLeaf = (day, cid, sp, by, gb) => sha256(concat(Uint8Array.of(2), uint(day, 2), uint(cid, 4), uint(sp, 4), sha256(utf8(String(by).toLowerCase())), gb));
  return { sha256, utf8, hex, unhex, concat, uint, canon, merkleRoot, merkleProof, merkleVerify, genomeBytes, speciesLeaf, fossilLeaf, captureLeaf };
});
