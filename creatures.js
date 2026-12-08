/* Primordial creature + scenery builder.
   Creatures are grown from their genome: a smooth body lofted along a spine, a head with a face,
   limbs, fins or wings, and ornaments, painted with patterns that wrap the body.
   Local space: +X forward, +Y up, feet (or belly) near y = 0. Requires global THREE at call time.
   Vertex attributes: position, normal, color, anim (vec3: leg swing, spine wave, wing flap),
   hip (vec4: leg pivot x, y, -, phase | wing root -, y, z, -), glow (float). */
(function (root) {
  'use strict';

  function rng32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const gauss = (x, m, s) => Math.exp(-((x - m) / s) * ((x - m) / s));

  function kit() {
    const THREE = root.THREE;
    const parts = [];
    const v3 = (x, y, z) => new THREE.Vector3(x, y, z);
    const M = (pos, rot, scl) => new THREE.Matrix4().compose(pos || v3(0, 0, 0), rot || new THREE.Quaternion(), scl || v3(1, 1, 1));
    // generic part: color/anim/glow/hip may be constants or functions of the vertex position
    const add = (geo, color, anim, m, glow, hip) => {
      if (m) geo.applyMatrix4(m);
      if (!geo.attributes.normal) geo.computeVertexNormals();
      parts.push({ geo, color, anim, glow: glow || 0, hip });
    };
    const limb = (from, to, r0, r1, color, anim, glow, radial, hip) => {
      const dir = to.clone().sub(from), L = dir.length();
      const q = new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), dir.clone().normalize());
      add(new THREE.CylinderGeometry(r1, r0, L, Math.min(radial || 6, 6), 1), color, anim, M(from.clone().add(to).multiplyScalar(0.5), q), glow, hip);
      add(new THREE.SphereGeometry(r0, 6, 4), color, anim, M(from), glow, hip);
    };
    const tri = (pts, color, anim, glow, hip) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      g.computeVertexNormals();
      add(g, color, anim, null, glow, hip);
    };
    // tapered tube along a list of points (horns, tails, bones)
    const sweep = (pts, r0, r1, color, anim, glow, radial, hip) => {
      const curve = new THREE.CatmullRomCurve3(pts);
      const n = Math.max(3, pts.length * 2), rs = Math.min(radial || 6, 6);
      const geo = new THREE.TubeGeometry(curve, n, 1, rs, false);
      const P = geo.attributes.position, C = curve.getSpacedPoints(n);
      for (let i = 0; i <= n; i++) {
        const r = r0 + (r1 - r0) * (i / n);
        for (let j = 0; j <= rs; j++) {
          const k = i * (rs + 1) + j;
          const c = C[i];
          P.setXYZ(k, c.x + (P.getX(k) - c.x) * r, c.y + (P.getY(k) - c.y) * r, c.z + (P.getZ(k) - c.z) * r);
        }
      }
      geo.computeVertexNormals();
      add(geo, color, anim, null, glow, hip);
    };
    return { THREE, parts, v3, M, add, limb, tri, sweep };
  }

  // Merges parts into one indexed geometry. A part may carry precomputed per-vertex arrays.
  function mergeParts(parts) {
    const THREE = root.THREE;
    let nv = 0, ni = 0;
    for (const p of parts) { nv += p.geo.attributes.position.count; ni += p.geo.index ? p.geo.index.count : p.geo.attributes.position.count; }
    const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), col = new Float32Array(nv * 3), anim = new Float32Array(nv * 3), hip = new Float32Array(nv * 4), glow = new Float32Array(nv);
    const index = new Uint32Array(ni);
    let o = 0, oi = 0;
    const tmp = new THREE.Vector3();
    const val = (f, x, d) => (typeof f === 'function' ? f(x) : (f === undefined || f === null ? d : f));
    for (const p of parts) {
      const P = p.geo.attributes.position, N = p.geo.attributes.normal, base = o;
      for (let i = 0; i < P.count; i++) {
        tmp.set(P.getX(i), P.getY(i), P.getZ(i));
        pos[o * 3] = tmp.x; pos[o * 3 + 1] = tmp.y; pos[o * 3 + 2] = tmp.z;
        nor[o * 3] = N.getX(i); nor[o * 3 + 1] = N.getY(i); nor[o * 3 + 2] = N.getZ(i);
        if (p.colors) { col[o * 3] = p.colors[i * 3]; col[o * 3 + 1] = p.colors[i * 3 + 1]; col[o * 3 + 2] = p.colors[i * 3 + 2]; }
        else { const c = val(p.color, tmp); col[o * 3] = c.r; col[o * 3 + 1] = c.g; col[o * 3 + 2] = c.b; }
        const a = p.anims ? [p.anims[i * 3], p.anims[i * 3 + 1], p.anims[i * 3 + 2]] : val(p.anim, tmp, [0, 0, 0]);
        anim[o * 3] = a[0]; anim[o * 3 + 1] = a[1]; anim[o * 3 + 2] = a[2];
        const h = val(p.hip, tmp, [0, 0, 0, 0]);
        hip[o * 4] = h[0]; hip[o * 4 + 1] = h[1]; hip[o * 4 + 2] = h[2]; hip[o * 4 + 3] = h[3];
        glow[o] = p.glows ? p.glows[i] : val(p.glow, tmp, 0);
        o++;
      }
      if (p.geo.index) { const I = p.geo.index.array; for (let k = 0; k < I.length; k++) index[oi++] = I[k] + base; }
      else for (let k = 0; k < P.count; k++) index[oi++] = base + k;
      p.geo.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setAttribute('anim', new THREE.BufferAttribute(anim, 3));
    geo.setAttribute('hip', new THREE.BufferAttribute(hip, 4));
    geo.setAttribute('glow', new THREE.BufferAttribute(glow, 1));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    return geo;
  }

  // ======================= CREATURES =======================
  function build(g, seed) {
    const K = kit(), { THREE, v3, M, add, limb, tri, sweep } = K;
    const R = rng32((seed || 1) * 9973 + 17);
    const C = (h, s, l) => new THREE.Color().setHSL(((h % 1) + 1) % 1, Math.max(0, Math.min(1, s)), Math.max(0, Math.min(1, l)));
    const pick = a => a[Math.floor(R() * a.length)];

    // ---------- plan ----------
    const plan = g.wings > 0.5 ? 'flier' : g.legs >= 0.3 ? 'walker' : 'swimmer';
    const hunter = g.diet > 0.55, filter = g.diet < 0.18;
    const ray = plan === 'swimmer' && g.size > 0.38 && R() < 0.45;
    const eel = plan === 'swimmer' && !ray && g.cells > 0.55 && R() < 0.6;
    const L = (plan === 'flier' ? 1.1 : 1.5) + g.cells * 1.2 + (eel ? 1.4 : 0);
    const girth = 0.24 + g.size * 0.2 + (g.diet < 0.35 ? 0.04 : 0) - (eel ? 0.06 : 0);
    const headR = girth * (0.78 + g.sense * 0.18 + (hunter ? 0.2 : 0) + R() * 0.12);
    const legH = plan === 'walker' ? 0.42 + g.legs * 0.45 : plan === 'flier' ? 0.3 : 0;
    const wide = ray ? 2.4 : 1;

    // ---------- palette ----------
    const hue = g.hue;
    const hue2 = hue + pick([0.5, 0.12, -0.12, 0.33]);
    const sat = 0.5 + R() * 0.3;
    const base = C(hue, sat, 0.44 + R() * 0.08);
    const accent = C(hue2, Math.min(1, sat + 0.15), 0.52);
    const belly = C(hue + 0.04, sat * 0.4, 0.8);
    const dark = C(hue, sat * 0.7, 0.2);
    const bone = C(0.1, 0.25, 0.84);
    const horn = C(0.08, 0.35, 0.28);
    const lum = hunter ? C(0.02, 1, 0.58) : C(hue2 + 0.06, 0.95, 0.62);
    const biolum = R() < 0.4;
    const pattern = Math.floor(R() * 5); // bands, spots, dorsal stripe, saddles, fade
    const pk = 10 + R() * 14, pk2 = 3 + Math.floor(R() * 4);

    // ---------- spine ----------
    let ctrl, baseY;
    if (plan === 'walker') {
      baseY = legH + girth * 0.55;
      const neckUp = 0.15 + g.sense * 0.3 + (hunter ? -0.05 : 0.08);
      ctrl = [[-L * 0.55 - R() * 0.3, baseY - 0.1 + R() * 0.35], [-L * 0.36, baseY + 0.04], [-L * 0.12, baseY + 0.1], [L * 0.14, baseY + 0.06], [L * 0.34, baseY + neckUp * 0.8], [L * 0.5, baseY + neckUp]];
    } else if (plan === 'flier') {
      baseY = legH + girth * 0.8 + 0.4;
      ctrl = [[-L * 0.6, baseY - 0.05], [-L * 0.3, baseY], [0, baseY + 0.04], [L * 0.25, baseY + 0.08], [L * 0.45, baseY + 0.12]];
    } else {
      baseY = girth * (ray ? 0.7 : 1.15);
      ctrl = eel
        ? [[-L * 0.55, baseY], [-L * 0.3, baseY], [-L * 0.05, baseY], [L * 0.2, baseY], [L * 0.5, baseY]]
        : [[-L * 0.55, baseY + 0.02], [-L * 0.25, baseY], [0, baseY + 0.02], [L * 0.28, baseY], [L * 0.5, baseY - 0.03]];
    }
    const curve = new THREE.CatmullRomCurve3(ctrl.map(([x, y]) => v3(x, y, 0)), false, 'centripetal');
    const tailX = ctrl[0][0], headX = ctrl[ctrl.length - 1][0];
    const tOfX = x => Math.max(0, Math.min(1, (x - tailX) / (headX - tailX)));
    const waveW = t => (plan === 'swimmer' ? Math.pow(1 - t, 1.4) * (eel ? 1.6 : 1.1) : Math.pow(Math.max(0, 1 - t * 2.2), 2) * 0.8);
    const waveAt = p => [0, waveW(tOfX(p.x)), 0];

    const neckPinch = plan === 'walker' ? 0.42 : plan === 'flier' ? 0.3 : (eel ? 0 : 0.12);
    const bellyBulge = g.diet < 0.35 ? 0.35 : 0.18;
    function radius(t) {
      const tail = 0.05 + 0.95 * smooth(0, eel ? 0.2 : 0.38, t);
      let r = tail * (1 + bellyBulge * gauss(t, 0.45, 0.2));
      r *= 1 - neckPinch * gauss(t, 0.78, 0.07);
      const head = headR / girth;
      r = r + (head - r) * smooth(0.82, 0.9, t);
      r *= 1 - 0.72 * smooth(0.93, 1.0, t);
      return Math.max(0.03, r) * girth;
    }

    // ---------- skin ----------
    function skin(t, ang, p) {
      const top = Math.sin(ang);
      let c = base.clone(), mark = false;
      if (pattern === 0) mark = Math.sin(t * pk) > 0.45 && top > -0.4 && t < 0.86;
      else if (pattern === 1) mark = Math.sin(t * pk * 2.1 + Math.cos(ang * pk2) * 2) * Math.sin(ang * pk2 * 2 + t * 9) > 0.55 && top > -0.5;
      else if (pattern === 2) mark = top > 0.78 && t > 0.05;
      else if (pattern === 3) mark = top > 0.2 && Math.sin(t * pk * 0.7) > 0.2 && t < 0.85;
      else c.lerp(accent, smooth(0.2, 1, 1 - t) * 0.8);
      if (mark) c = accent.clone();
      if (top < -0.25) c.lerp(belly, smooth(-0.25, -0.7, top));
      if (t > 0.9 && top > 0.3) c.lerp(dark, 0.15);
      return [c, mark && biolum ? 0.7 : 0];
    }

    // ---------- body: loft along the spine ----------
    {
      const NS = eel ? 32 : 24, NR = 12;
      const pts = curve.getSpacedPoints(NS);
      const pos = [], cols = [], anims = [], glows = [], idx = [];
      const T = new THREE.Vector3(), S = new THREE.Vector3(), U = new THREE.Vector3(), up = v3(0, 1, 0);
      for (let i = 0; i <= NS; i++) {
        const t = i / NS;
        T.copy(pts[Math.min(NS, i + 1)]).sub(pts[Math.max(0, i - 1)]).normalize();
        S.crossVectors(T, up).normalize(); U.crossVectors(S, T).normalize();
        const r = radius(t);
        const rx = r * wide * (ray ? (1 - 0.6 * smooth(0.85, 1, t)) : 1), ry = r * (ray ? 0.38 : 0.88);
        for (let j = 0; j <= NR; j++) {
          const ang = (j / NR) * Math.PI * 2;
          const sx = Math.cos(ang), sy = Math.sin(ang);
          const flatBelly = sy < 0 ? 0.82 : 1;
          const p = pts[i].clone().addScaledVector(S, sx * rx).addScaledVector(U, sy * ry * flatBelly);
          pos.push(p.x, p.y, p.z);
          const [c, gl] = skin(t, ang, p);
          cols.push(c.r, c.g, c.b);
          anims.push(0, waveW(t), 0);
          glows.push(gl);
        }
      }
      for (let i = 0; i < NS; i++) for (let j = 0; j < NR; j++) {
        const a = i * (NR + 1) + j, b = a + NR + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      geo.setIndex(idx);
      geo.computeVertexNormals();
      K.parts.push({ geo, colors: cols, anims, glows });
    }

    // frame helpers on the spine
    const at = t => curve.getPointAt(t);
    const tanAt = t => curve.getTangentAt(Math.min(0.999, Math.max(0.001, t))).normalize();
    const sideAt = t => new THREE.Vector3().crossVectors(tanAt(t), v3(0, 1, 0)).normalize();
    const upAt = t => new THREE.Vector3().crossVectors(sideAt(t), tanAt(t)).normalize();
    const surf = (t, ang, out) => { const r = radius(t) * (out || 1); return at(t).addScaledVector(sideAt(t), Math.cos(ang) * r * wide).addScaledVector(upAt(t), Math.sin(ang) * r * 0.88); };

    // ---------- head: eyes with lids and pupils ----------
    const tH = 0.9, hc = at(tH), hf = tanAt(0.95), hs = sideAt(tH), hu = upAt(tH);
    const nEyes = g.sense > 0.85 ? 4 : g.sense > 0.6 ? 3 : (R() < 0.12 ? 1 : 2);
    const stalks = g.sense > 0.72 && R() < 0.6;
    const eR = headR * (0.3 + g.sense * 0.12) * (nEyes > 2 ? 0.75 : 1);
    const slit = hunter;
    const lidCover = hunter ? 0.55 : (g.diet < 0.3 ? 0.42 : 0.3);   // hunters glare, grazers look sleepy
    const lidTilt = hunter ? 0.45 : -0.15;
    const iris = hunter ? C(0.1, 0.9, 0.55) : C(hue2 + 0.1, 0.7, 0.55);
    for (let e = 0; e < nEyes; e++) {
      let side = 0, lift = 0.5;
      if (nEyes === 1) side = 0;
      else if (nEyes === 2) side = e ? 1 : -1;
      else if (nEyes === 3) { side = [-1, 0, 1][e]; lift = e === 1 ? 0.8 : 0.45; }
      else { side = [-1, -0.45, 0.45, 1][e]; lift = [0.4, 0.75, 0.75, 0.4][e]; }
      let pos = hc.clone().addScaledVector(hf, headR * 0.42).addScaledVector(hu, headR * lift).addScaledVector(hs, headR * 0.62 * side);
      const out = hf.clone().multiplyScalar(0.9).addScaledVector(hs, side * 0.6).addScaledVector(hu, 0.15).normalize();
      if (stalks) {
        const tip = pos.clone().addScaledVector(hu, headR * 0.9).addScaledVector(hs, side * headR * 0.35).addScaledVector(hf, headR * 0.15);
        sweep([pos, pos.clone().lerp(tip, 0.5).addScaledVector(hu, 0.05), tip], headR * 0.12, headR * 0.08, base, waveAt);
        pos = tip;
      }
      const w = waveAt(pos);
      add(new THREE.SphereGeometry(eR, 9, 6), C(0.12, 0.15, 0.92), () => w, M(pos));
      const ip = pos.clone().addScaledVector(out, eR * 0.62);
      add(new THREE.SphereGeometry(eR * 0.52, 8, 5), iris, () => w, M(ip, new THREE.Quaternion().setFromUnitVectors(v3(0, 0, 1), out), v3(1, 1, 0.5)), biolum || hunter ? 0.5 : 0.15);
      const pq = new THREE.Quaternion().setFromUnitVectors(v3(0, 0, 1), out);
      add(new THREE.SphereGeometry(eR * 0.26, 6, 4), C(0, 0, 0.02), () => w, M(pos.clone().addScaledVector(out, eR * 0.86), pq, slit ? v3(0.35, 1.25, 0.4) : v3(1, 1, 0.4)));
      add(new THREE.SphereGeometry(eR * 0.09, 4, 3), C(0, 0, 1), () => w, M(pos.clone().addScaledVector(out, eR * 0.98).addScaledVector(hu, eR * 0.22).addScaledVector(hs, eR * 0.12)), 0.6);
      // upper lid: a cap of skin closing over the top of the eye, tilted for expression
      const lidAxis = hu.clone().multiplyScalar(Math.cos(lidCover * 1.2)).addScaledVector(out, Math.sin(lidCover * 1.2) * 0.6).addScaledVector(hs, -side * lidTilt * 0.5).normalize();
      add(new THREE.SphereGeometry(eR * 1.1, 9, 4, 0, Math.PI * 2, 0, Math.PI * (0.32 + lidCover * 0.35)), stalks ? base : base.clone().lerp(dark, 0.15), () => w,
        M(pos, new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), lidAxis)));
    }

    // ---------- mouth ----------
    const snout = at(0.995), sf = tanAt(0.99);
    const mouthY = -headR * 0.28;
    if (hunter) {
      // lower jaw hanging slightly open, both jaws lined with teeth
      const j0 = at(0.86).addScaledVector(hu, mouthY * 1.4), j1 = snout.clone().addScaledVector(hu, mouthY * 1.6).addScaledVector(sf, 0.04);
      sweep([j0, j0.clone().lerp(j1, 0.5).addScaledVector(hu, -0.04), j1], headR * 0.55, headR * 0.18, base.clone().lerp(belly, 0.4), waveAt, 0, 9);
      add(new THREE.SphereGeometry(headR * 0.32, 8, 6), C(0.98, 0.7, 0.22), () => [0, 0, 0], M(at(0.93).addScaledVector(hu, mouthY * 1.1), null, v3(1.6, 0.55, 1.1)), 0.15);
      const nT = 5 + Math.floor(g.diet * 4);
      for (let k = 0; k < nT; k++) {
        const f = 0.25 + 0.7 * k / (nT - 1);
        for (const sd of [-1, 1]) {
          const up0 = at(0.86 + 0.13 * f).addScaledVector(hu, mouthY * 0.85).addScaledVector(hs, sd * headR * 0.45 * (1.15 - f));
          add(new THREE.ConeGeometry(headR * 0.06, headR * (0.22 + 0.1 * (k % 2)), 4), bone, () => [0, 0, 0], M(up0.clone().addScaledVector(hu, -headR * 0.1), new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), v3(0, -1, 0))));
          const lo0 = j0.clone().lerp(j1, f).addScaledVector(hs, sd * headR * 0.3 * (1.2 - f)).addScaledVector(hu, headR * 0.12);
          add(new THREE.ConeGeometry(headR * 0.055, headR * 0.2, 4), bone, () => [0, 0, 0], M(lo0.addScaledVector(hu, headR * 0.08)));
        }
      }
    } else if (plan === 'walker' && R() < 0.55) {
      // beak
      const b0 = at(0.965), q = new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), sf.clone().addScaledVector(hu, -0.35).normalize());
      add(new THREE.ConeGeometry(headR * 0.42, headR * 1.1, 10), horn, () => [0, 0, 0], M(b0.clone().addScaledVector(sf, headR * 0.45).addScaledVector(hu, -headR * 0.15), q, v3(1, 1, 0.75)));
    } else {
      // soft lips / sucker mouth, raised to sit on the snout tip instead of clipping into the chin
      const mq = new THREE.Quaternion().setFromUnitVectors(v3(0, 0, 1), sf), mp = snout.clone().addScaledVector(hu, mouthY * 0.12);
      add(new THREE.TorusGeometry(headR * 0.22, headR * 0.08, 8, 16), dark.clone().lerp(C(0.98, 0.5, 0.45), 0.5), () => [0, 0, 0], M(mp, mq));
      add(new THREE.SphereGeometry(headR * 0.2, 10, 8), dark.clone().multiplyScalar(0.3), () => [0, 0, 0], M(mp.clone().addScaledVector(sf, -headR * 0.06), mq, v3(1, 1, 0.35)));
    }
    if (filter || (plan === 'swimmer' && R() < 0.35)) {
      // barbels / whiskers
      const nb = 2 + Math.floor(R() * 3);
      for (let k = 0; k < nb; k++) for (const sd of [-1, 1]) {
        const s0 = at(0.97).addScaledVector(hu, mouthY).addScaledVector(hs, sd * headR * (0.2 + 0.15 * k));
        sweep([s0, s0.clone().addScaledVector(sf, 0.2).addScaledVector(hs, sd * 0.15).addScaledVector(hu, -0.1), s0.clone().addScaledVector(sf, 0.3).addScaledVector(hs, sd * 0.3).addScaledVector(hu, -0.3)],
          headR * 0.06, headR * 0.015, base.clone().lerp(belly, 0.5), p => [0, 0.5, 0], 0, 5);
      }
    }

    // ---------- head ornaments ----------
    if (g.armor > 0.4 && R() < 0.75) {
      const style = Math.floor(R() * 3);
      if (style === 0) { // curling horns
        for (const sd of [-1, 1]) {
          const h0 = hc.clone().addScaledVector(hu, headR * 0.75).addScaledVector(hs, sd * headR * 0.5);
          const hl = 0.35 + g.armor * 0.5;
          sweep([h0, h0.clone().addScaledVector(hu, hl * 0.6).addScaledVector(hs, sd * hl * 0.4), h0.clone().addScaledVector(hu, hl * 0.8).addScaledVector(hs, sd * hl * 0.6).addScaledVector(hf, -hl * 0.6), h0.clone().addScaledVector(hu, hl * 0.4).addScaledVector(hs, sd * hl * 0.7).addScaledVector(hf, -hl * 0.9)],
            headR * 0.22, headR * 0.03, p => (Math.sin(p.y * 60) > 0.6 ? horn : bone), waveAt, 0, 8);
        }
      } else if (style === 1) { // nose horn(s)
        const n0 = at(0.97).addScaledVector(hu, headR * 0.35);
        sweep([n0, n0.clone().addScaledVector(hu, 0.25).addScaledVector(sf, 0.08), n0.clone().addScaledVector(hu, 0.42).addScaledVector(sf, -0.06)], headR * 0.25, headR * 0.02, bone, waveAt, 0, 8);
        if (R() < 0.5) { const n1 = at(0.92).addScaledVector(hu, headR * 0.8); add(new THREE.ConeGeometry(headR * 0.15, headR * 0.6, 7), bone, waveAt, M(n1.addScaledVector(hu, headR * 0.25))); }
      } else { // crown of spikes
        for (let k = 0; k < 5; k++) {
          const a = -0.9 + k * 0.45, d = hu.clone().multiplyScalar(Math.cos(a)).addScaledVector(hs, Math.sin(a)).addScaledVector(hf, -0.5).normalize();
          add(new THREE.ConeGeometry(headR * 0.1, headR * (0.6 + 0.3 * Math.cos(a)), 6), bone, waveAt, M(hc.clone().addScaledVector(d, headR * 1.1), new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), d)));
        }
      }
    }
    if (g.herd > 0.4) { // display frill behind the head: ribs with membrane, glowing tips
      const tF = 0.82, fc = at(tF), fs = sideAt(tF), fu = upAt(tF), ft = tanAt(tF);
      const nR = 7, span = headR * (1.6 + g.herd * 1.2);
      const tips = [];
      for (let k = 0; k < nR; k++) {
        const a = -1.35 + (2.7 * k) / (nR - 1);
        const d = fu.clone().multiplyScalar(Math.cos(a)).addScaledVector(fs, Math.sin(a)).addScaledVector(ft, -0.45).normalize();
        tips.push(fc.clone().addScaledVector(d, span));
      }
      for (let k = 0; k < nR - 1; k++) tri([fc.x, fc.y, fc.z, tips[k].x, tips[k].y, tips[k].z, tips[k + 1].x, tips[k + 1].y, tips[k + 1].z], p => (p.distanceTo(fc) > span * 0.75 ? accent : base.clone().lerp(accent, 0.4)), waveAt, p => (p.distanceTo(fc) > span * 0.8 ? 0.6 : 0));
      tips.forEach(tp => { sweep([fc, fc.clone().lerp(tp, 0.5), tp], headR * 0.06, headR * 0.03, dark, waveAt, 0, 5); add(new THREE.SphereGeometry(headR * 0.1, 8, 6), lum, waveAt, M(tp), 1.1); });
    }
    if (g.sense > 0.5 && !stalks && R() < 0.7) { // antennae with lure bulbs
      for (const sd of [-1, 1]) {
        const a0 = hc.clone().addScaledVector(hu, headR * 0.8).addScaledVector(hs, sd * headR * 0.3);
        const al = 0.5 + g.sense * 0.5;
        const a1 = a0.clone().addScaledVector(hu, al * 0.7).addScaledVector(hf, al * 0.4).addScaledVector(hs, sd * al * 0.25);
        const a2 = a1.clone().addScaledVector(hf, al * 0.35).addScaledVector(hu, -al * 0.15).addScaledVector(hs, sd * al * 0.1);
        sweep([a0, a1, a2], headR * 0.07, headR * 0.03, dark, waveAt, 0, 5);
        add(new THREE.SphereGeometry(headR * 0.14, 8, 6), lum, waveAt, M(a2), 1.4);
      }
    }

    // ---------- back: plates, spikes, sail, fur ----------
    if (g.armor > 0.25) {
      const plates = g.armor > 0.55 && R() < 0.65;
      const n = 6 + Math.floor(g.cells * 6);
      for (let k = 0; k < n; k++) {
        const t = 0.18 + (0.62 * k) / (n - 1), tp = surf(t, Math.PI / 2, 0.92), u = upAt(t);
        const s = (0.55 + 0.45 * gauss(t, 0.45, 0.25)) * (0.18 + g.armor * 0.25);
        if (plates) {
          add(new THREE.SphereGeometry(1, 8, 6), p => (Math.abs(p.y - tp.y - s * 0.6) < s * 0.15 ? accent : horn.clone().lerp(base, 0.35)), waveAt,
            M(tp.clone().addScaledVector(u, s * 0.6).addScaledVector(sideAt(t), (k % 2 ? 1 : -1) * radius(t) * 0.12), new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), u), v3(s * 0.55, s, s * 0.12)));
        } else {
          add(new THREE.ConeGeometry(s * 0.22, s * 1.1, 6), bone, waveAt, M(tp.clone().addScaledVector(u, s * 0.45), new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), u.clone().addScaledVector(tanAt(t), -0.4).normalize())));
        }
      }
      if (plan === 'walker' && g.armor > 0.6 && R() < 0.6) { // tail club
        const tc = at(0.04);
        add(new THREE.SphereGeometry(girth * 0.55, 12, 10), horn.clone().lerp(base, 0.3), waveAt, M(tc, null, v3(1.3, 0.9, 1)));
        for (let k = 0; k < 6; k++) { const d = v3(Math.cos(k), Math.sin(k * 2.1), Math.sin(k)).normalize(); add(new THREE.ConeGeometry(girth * 0.08, girth * 0.45, 5), bone, waveAt, M(tc.clone().addScaledVector(d, girth * 0.6), new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), d))); }
      }
    }
    if (plan === 'swimmer' && (g.speed > 0.45 || ray === false && R() < 0.4)) { // dorsal sail
      const t0 = 0.3, t1 = 0.72, n = 10, hgt = 0.2 + g.speed * 0.45;
      for (let k = 0; k < n; k++) {
        const ta = t0 + (t1 - t0) * k / n, tb = t0 + (t1 - t0) * (k + 1) / n;
        const pa = surf(ta, Math.PI / 2, 0.9), pb = surf(tb, Math.PI / 2, 0.9);
        const ha = hgt * Math.sin(Math.PI * (k / n)), hb = hgt * Math.sin(Math.PI * ((k + 1) / n));
        const qa = pa.clone().addScaledVector(upAt(ta), ha), qb = pb.clone().addScaledVector(upAt(tb), hb);
        tri([pa.x, pa.y, pa.z, pb.x, pb.y, pb.z, qb.x, qb.y, qb.z, pa.x, pa.y, pa.z, qb.x, qb.y, qb.z, qa.x, qa.y, qa.z], p => (biolum && p.y > baseY + hgt * 0.6 ? lum : accent.clone().lerp(dark, 0.25)), waveAt, p => (biolum && p.y > baseY + hgt * 0.6 ? 0.6 : 0));
      }
    }
    if (g.cold > 0.55) {
      const pale = C(hue + 0.05, 0.25, 0.85);
      for (let k = 0; k < 24; k++) {
        const t = 0.1 + R() * 0.75, ang = 0.3 + R() * 2.5, p = surf(t, ang, 0.95);
        const n = p.clone().sub(at(t)).normalize().addScaledVector(tanAt(t), -0.6).normalize();
        add(new THREE.ConeGeometry(girth * 0.09, girth * 0.4, 4), pale, waveAt, M(p.addScaledVector(n, girth * 0.15), new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), n)));
      }
    }

    // ---------- tail end ----------
    if (plan === 'swimmer' && !eel) {
      const tp = at(0.02), tf = tanAt(0.02).negate(), tu = upAt(0.02), fl = 0.35 + g.speed * 0.4;
      const a = tp.clone().addScaledVector(tf, fl).addScaledVector(tu, fl * 0.75), b = tp.clone().addScaledVector(tf, fl * 0.55), c = tp.clone().addScaledVector(tf, fl).addScaledVector(tu, -fl * 0.65);
      const fc = p => (biolum && p.distanceTo(tp) > fl * 0.75 ? lum : accent.clone().lerp(dark, 0.2));
      const fg = p => (biolum && p.distanceTo(tp) > fl * 0.75 ? 0.8 : 0);
      tri([tp.x, tp.y, tp.z, a.x, a.y, a.z, b.x, b.y, b.z, tp.x, tp.y, tp.z, b.x, b.y, b.z, c.x, c.y, c.z], fc, () => [0, 1.6, 0], fg);
    } else if (plan === 'walker' && !(g.armor > 0.6) && R() < 0.6) {
      const tp = at(0.01);
      add(new THREE.SphereGeometry(girth * 0.3, 8, 6), accent, waveAt, M(tp, null, v3(1.6, 0.8, 0.8)));
    }

    // ---------- fins ----------
    if (plan === 'swimmer') {
      const fins = [[0.68, ray ? 1.0 : 0.5], [0.38, ray ? 0 : 0.3]];
      fins.forEach(([t, size]) => {
        if (!size) return;
        for (const sd of [-1, 1]) {
          const r0 = surf(t, sd > 0 ? -0.25 : Math.PI + 0.25, 0.95), s = sideAt(t).multiplyScalar(sd), tb = tanAt(t);
          const p1 = r0.clone().addScaledVector(s, size).addScaledVector(tb, -size * 0.45).addScaledVector(upAt(t), -size * 0.15);
          const p2 = r0.clone().addScaledVector(tb, -size * 0.7);
          tri([r0.x, r0.y, r0.z, p1.x, p1.y, p1.z, p2.x, p2.y, p2.z], p => accent.clone().lerp(dark, 0.3 * Math.sin(p.x * 40)), () => [0, 0.3, 0.6 * sd], 0, [0, r0.y, r0.z, 0]);
        }
      });
    }

    // ---------- legs ----------
    if (plan === 'walker' || plan === 'flier') {
      const pairs = plan === 'flier' ? [0.5] : (g.cells > 0.6 ? [0.66, 0.46, 0.26] : [0.66, 0.28]);
      pairs.forEach((t, k) => {
        const front = k === 0;
        for (const sd of [-1, 1]) {
          const s = sideAt(t).multiplyScalar(sd), tf = tanAt(t);
          const hip = surf(t, sd > 0 ? -0.55 : Math.PI + 0.55, 0.8);
          const footY = plan === 'flier' ? hip.y - legH * 0.8 : 0.04;
          const knee = hip.clone().addScaledVector(s, 0.12 + girth * 0.4).addScaledVector(tf, front ? 0.12 : -0.16); knee.y = footY + (hip.y - footY) * 0.55;
          const ankle = hip.clone().addScaledVector(s, 0.08 + girth * 0.5).addScaledVector(tf, front ? -0.02 : 0.08); ankle.y = footY + 0.07;
          const phase = (k % 2 === 0 ? 0 : Math.PI) + (sd > 0 ? 0 : Math.PI);
          const hipA = [hip.x, hip.y, 0, phase];
          const lw = p => [Math.max(0, Math.min(1, (hip.y - p.y) / (hip.y - footY + 1e-3))) * (plan === 'flier' ? 0.3 : 1), 0, 0];
          const thick = girth * (plan === 'flier' ? 0.18 : 0.34);
          const legCol = base.clone().lerp(dark, 0.25);
          sweep([hip, hip.clone().lerp(knee, 0.5).addScaledVector(s, 0.03), knee], thick, thick * 0.6, legCol, lw, 0, 8, hipA);
          sweep([knee, knee.clone().lerp(ankle, 0.5).addScaledVector(tf, front ? -0.02 : 0.03), ankle], thick * 0.6, thick * 0.38, legCol.clone().lerp(dark, 0.3), lw, 0, 7, hipA);
          for (let toe = -1; toe <= 1; toe++) {
            const d = tf.clone().addScaledVector(s, toe * 0.55).normalize();
            const tip = ankle.clone().addScaledVector(d, thick * 1.8); tip.y = footY;
            const toeLen = ankle.distanceTo(tip);
            add(new THREE.ConeGeometry(thick * 0.28, toeLen * 1.15, 4, 1), p => (p.distanceTo(ankle) > toeLen * 0.8 ? bone : dark), lw, M(ankle.clone().lerp(tip, 0.55), new THREE.Quaternion().setFromUnitVectors(v3(0, 1, 0), tip.clone().sub(ankle).normalize())), 0, hipA);
          }
        }
      });
    }

    // ---------- wings: bat-like, bones + membrane ----------
    if (plan === 'flier') {
      const t = 0.62, span = 0.75 + g.wings * 0.85, tf = tanAt(t);
      for (const sd of [-1, 1]) {
        const s = sideAt(t).multiplyScalar(sd);
        const sh = surf(t, Math.PI / 2 - sd * 0.9, 0.85);
        const hipW = [0, sh.y, sh.z, 0];
        const fw = p => [0, 0, sd * Math.min(1, Math.abs(p.z - sh.z) / (span * 0.3))];
        const el = sh.clone().addScaledVector(s, span * 0.35).addScaledVector(tf, 0.12).addScaledVector(v3(0, 1, 0), 0.15);
        const wr = sh.clone().addScaledVector(s, span * 0.62).addScaledVector(tf, 0.02).addScaledVector(v3(0, 1, 0), 0.08);
        const f = [0.15, -0.25, -0.65].map((b, i) => sh.clone().addScaledVector(s, span * (1.0 - i * 0.12)).addScaledVector(tf, b * span * 0.6 - 0.1).addScaledVector(v3(0, 1, 0), -0.02 * i));
        const trail = surf(0.3, Math.PI / 2 - sd * 1.2, 0.9);
        const memDark = C(hue2, sat, 0.26), memLight = C(hue2, sat + 0.1, 0.42);
        const memC = p => memDark.clone().lerp(memLight, 0.5 + 0.5 * Math.sin(Math.abs(p.z - sh.z) * 14));
        const memG = p => (biolum ? 0.3 : 0);
        const T3 = (a, b, c) => tri([a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z], memC, fw, memG, hipW);
        T3(sh, el, wr); T3(sh, wr, f[2]); T3(wr, f[0], f[1]); T3(wr, f[1], f[2]); T3(sh, f[2], trail); T3(el, f[0], wr);
        const boneC = biolum ? lum : dark;
        sweep([sh, el], girth * 0.14, girth * 0.1, boneC, fw, biolum ? 0.8 : 0, 6, hipW);
        sweep([el, wr], girth * 0.1, girth * 0.07, boneC, fw, biolum ? 0.8 : 0, 6, hipW);
        f.forEach(fp => sweep([wr, fp], girth * 0.06, girth * 0.02, boneC, fw, biolum ? 0.8 : 0, 5, hipW));
        add(new THREE.ConeGeometry(girth * 0.05, girth * 0.3, 5), bone, fw, M(el.clone().addScaledVector(v3(0, 1, 0), girth * 0.12)), 0, hipW);
      }
    }

    const geo = mergeParts(K.parts);
    // normalise size: longest horizontal extent ~2.2 units, centred on the body
    geo.computeBoundingBox();
    const bb = geo.boundingBox, ext = Math.max(bb.max.x - bb.min.x, (bb.max.z - bb.min.z) * 0.85);
    const k = 2.2 / ext, cx = (bb.max.x + bb.min.x) / 2;
    geo.translate(-cx, 0, 0); geo.scale(k, k, k);
    const H = geo.attributes.hip;
    for (let i = 0; i < H.count; i++) { H.setX(i, (H.getX(i) - cx) * k); H.setY(i, H.getY(i) * k); H.setZ(i, H.getZ(i) * k); }
    geo.computeBoundingSphere();
    geo.userData = { plan, flier: plan === 'flier' };
    return geo;
  }

  // ---------- scenery ----------
  function prop(kind, seed) {
    const K = kit(), { THREE, v3, M, add, limb } = K;
    const R = rng32(seed * 7919 + kind.length);
    const C = (h, s, l) => new THREE.Color().setHSL(((h % 1) + 1) % 1, s, l);
    if (kind === 'kelp') {
      const n = 3 + Math.floor(R() * 3);
      for (let i = 0; i < n; i++) {
        const h = 1.2 + R() * 1.4, ox = (R() - 0.5) * 0.5, oz = (R() - 0.5) * 0.5;
        const c = C(0.2 + R() * 0.1, 0.5, 0.26 + R() * 0.1);
        limb(v3(ox, 0, oz), v3(ox + (R() - 0.5) * 0.4, h, oz + (R() - 0.5) * 0.3), 0.05, 0.02, c, p => [0, p.y * 0.9, 0]);
        for (let k = 1; k < 5; k++) {
          const y = h * k / 5;
          add(new THREE.SphereGeometry(0.08, 6, 4), c.clone().offsetHSL(0, 0, 0.06), p => [0, p.y * 0.9, 0], M(v3(ox + 0.08, y, oz), null, v3(1.8, 0.5, 0.8)));
        }
        if (R() < 0.6) add(new THREE.SphereGeometry(0.06, 6, 5), C(0.45, 1, 0.6), p => [0, p.y * 0.9, 0], M(v3(ox, h * (0.5 + R() * 0.4), oz + 0.05), null, v3(1.6, 1.6, 1.6)), 1.4);
      }
    } else if (kind === 'coral') {
      const hue = [0.95, 0.55, 0.8, 0.45][Math.floor(R() * 4)];
      const n = 4 + Math.floor(R() * 5);
      for (let i = 0; i < n; i++) {
        const a = R() * 6.28, r = R() * 0.35, h = 0.25 + R() * 0.6;
        const tip = v3(Math.cos(a) * (r + 0.15), h, Math.sin(a) * (r + 0.15));
        limb(v3(Math.cos(a) * r, 0, Math.sin(a) * r), tip, 0.07, 0.04, C(hue, 0.25, 0.18), () => [0, 0.1, 0]);
        add(new THREE.SphereGeometry(0.08, 7, 5), C(hue, 0.9, 0.55), () => [0, 0.1, 0], M(tip), 1.6);
      }
    } else if (kind === 'boulder') {
      add(new THREE.DodecahedronGeometry(0.5 + R() * 0.5, 1), C(0.07 + R() * 0.04, 0.12, 0.32 + R() * 0.1), null,
        M(v3(0, 0.15, 0), new THREE.Quaternion().setFromEuler(new THREE.Euler(R(), R() * 3, R())), v3(1.2, 0.7 + R() * 0.6, 1)));
    } else if (kind === 'fungus') {
      const hue = [0.48, 0.78, 0.55, 0.3][Math.floor(R() * 4)];
      const n = 1 + Math.floor(R() * 4);
      for (let i = 0; i < n; i++) {
        const ox = (R() - 0.5) * 0.7, oz = (R() - 0.5) * 0.7, h = 0.4 + R() * 1.0, cr = 0.2 + R() * 0.3;
        limb(v3(ox, 0, oz), v3(ox + (R() - 0.5) * 0.2, h, oz), 0.07, 0.04, C(0.1, 0.1, 0.35), () => [0, 0.05, 0]);
        add(new THREE.SphereGeometry(cr, 14, 6, 0, 6.283, 0, Math.PI / 2), p => (Math.sin(p.x * 30) * Math.sin(p.z * 30) > 0.5 ? C(hue, 0.6, 0.75) : C(hue, 0.8, 0.35)),
          () => [0, 0.05, 0], M(v3(ox, h - 0.02, oz), null, v3(1, 0.6, 1)), p => (Math.sin(p.x * 30) * Math.sin(p.z * 30) > 0.5 ? 2.2 : 0.5));
      }
    } else if (kind === 'grass') {
      const n = 8 + Math.floor(R() * 8);
      for (let i = 0; i < n; i++) {
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler((R() - 0.5) * 0.6, 0, (R() - 0.5) * 0.6));
        add(new THREE.ConeGeometry(0.04, 0.35 + R() * 0.4, 3), C(0.2 + R() * 0.07, 0.45, 0.28 + R() * 0.12), p => [0, p.y * 0.5, 0], M(v3((R() - 0.5) * 0.9, 0.2, (R() - 0.5) * 0.9), q));
      }
    } else if (kind === 'fern') {
      const n = 5 + Math.floor(R() * 4), hue = 0.24 + R() * 0.1;
      for (let i = 0; i < n; i++) {
        const a = (i / n) * 6.283 + R() * 0.4, L = 0.7 + R() * 0.5;
        const dir = v3(Math.cos(a), 0.9 + R() * 0.4, Math.sin(a)).normalize();
        const tip = dir.clone().multiplyScalar(L);
        limb(v3(0, 0, 0), tip, 0.03, 0.01, C(hue, 0.45, 0.22), p => [0, p.y * 0.4, 0], 0, 4);
        for (let k = 1; k <= 5; k++) {
          const at = tip.clone().multiplyScalar(k / 6), side = v3(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(0.18 * (1.1 - k / 6));
          for (const sd of [-1, 1]) K.tri([at.x, at.y, at.z, at.x + side.x * sd + dir.x * 0.08, at.y + 0.04, at.z + side.z * sd + dir.z * 0.08, at.x + dir.x * 0.12, at.y + dir.y * 0.12, at.z + dir.z * 0.12], C(hue + 0.02, 0.55, 0.32), p => [0, p.y * 0.4, 0]);
        }
      }
    } else if (kind === 'puff') {
      const hue = [0.92, 0.08, 0.55, 0.75][Math.floor(R() * 4)];
      const n = 2 + Math.floor(R() * 4);
      for (let i = 0; i < n; i++) {
        const ox = (R() - 0.5) * 0.8, oz = (R() - 0.5) * 0.8, h = 0.25 + R() * 0.7, r = 0.14 + R() * 0.16;
        limb(v3(ox, 0, oz), v3(ox, h, oz), 0.04, 0.03, C(0.25, 0.3, 0.3), () => [0, 0.06, 0], 0, 5);
        add(new THREE.SphereGeometry(r, 12, 9), p => (Math.sin(p.y * 40) > 0.6 ? C(hue, 0.5, 0.82) : C(hue, 0.6, 0.6)), () => [0, 0.06, 0], M(v3(ox, h + r * 0.7, oz), null, v3(1, 1.15, 1)), 0.25);
      }
    } else if (kind === 'deadtree') {
      const bark = C(0.07, 0.2, 0.18);
      const grow = (from, dir, len, r, depth) => {
        const to = from.clone().add(dir.clone().multiplyScalar(len));
        limb(from, to, r, r * 0.65, bark, () => [0, 0.03, 0], 0, 5);
        if (depth <= 0) return;
        const nb = 2 + Math.floor(R() * 2);
        for (let b = 0; b < nb; b++) {
          const d = dir.clone().add(v3((R() - 0.5) * 1.4, R() * 0.4, (R() - 0.5) * 1.4)).normalize();
          grow(to, d, len * (0.55 + R() * 0.2), r * 0.6, depth - 1);
        }
      };
      grow(v3(0, -0.1, 0), v3((R() - 0.5) * 0.3, 1, (R() - 0.5) * 0.3).normalize(), 1.3 + R() * 0.8, 0.13, 3);
    } else if (kind === 'bones') {
      const b = C(0.1, 0.18, 0.78), L = 1.2 + R() * 1.2, n = 5 + Math.floor(R() * 4);
      limb(v3(-L / 2, 0.08, 0), v3(L / 2, 0.12, 0), 0.07, 0.05, b, null, 0, 6);
      for (let i = 0; i < n; i++) {
        const x = -L / 2 + (i + 0.5) * L / n, rib = 0.45 + R() * 0.25 - Math.abs(x) * 0.2;
        for (const sd of [-1, 1]) {
          const pts = [v3(x, 0.1, 0), v3(x + 0.05, rib * 0.8, rib * 0.55 * sd), v3(x + 0.1, rib * 0.25, rib * sd)];
          limb(pts[0], pts[1], 0.035, 0.03, b, null, 0, 5);
          limb(pts[1], pts[2], 0.03, 0.015, b, null, 0, 5);
        }
      }
      add(new THREE.SphereGeometry(0.22, 8, 6), b, null, M(v3(L / 2 + 0.2, 0.15, 0), null, v3(1.4, 0.8, 1)));
    } else if (kind === 'thorns') {
      const c = C(0.95, 0.3, 0.08);
      const n = 6 + Math.floor(R() * 6);
      for (let i = 0; i < n; i++) {
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler((R() - 0.5) * 1.2, R() * 6, (R() - 0.5) * 1.2));
        add(new THREE.ConeGeometry(0.05, 0.5 + R() * 0.7, 4), c, null, M(v3((R() - 0.5) * 0.8, 0.25, (R() - 0.5) * 0.8), q));
      }
      if (R() < 0.5) add(new THREE.SphereGeometry(0.07, 6, 5), C(0.98, 1, 0.5), null, M(v3(0, 0.6, 0)), 2.5);
    } else if (kind === 'worms') {
      const n = 6 + Math.floor(R() * 6);
      for (let i = 0; i < n; i++) {
        const ox = (R() - 0.5) * 0.8, oz = (R() - 0.5) * 0.8, h = 0.5 + R() * 1.0;
        limb(v3(ox, 0, oz), v3(ox, h, oz), 0.06, 0.05, C(0.1, 0.08, 0.6), p => [0, p.y * 0.3, 0]);
        add(new THREE.SphereGeometry(0.09, 6, 5), C(0.99, 0.9, 0.5), p => [0, p.y * 0.3, 0], M(v3(ox, h, oz), null, v3(1, 1.4, 1)), 2.5);
      }
    } else if (kind === 'crystal') {
      const n = 2 + Math.floor(R() * 4), hue = 0.72 + R() * 0.14;
      for (let i = 0; i < n; i++) {
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler((R() - 0.5) * 0.7, R() * 3, (R() - 0.5) * 0.7));
        add(new THREE.ConeGeometry(0.15 + R() * 0.12, 1.0 + R() * 1.6, 5), C(hue, 0.7, 0.35), null, M(v3((R() - 0.5) * 0.5, 0.5, (R() - 0.5) * 0.5), q), 1.3);
      }
    }
    const geo = mergeParts(K.parts);
    geo.computeBoundingSphere();
    return geo;
  }

  // Shared material: leg stepping around the hip, spine wave, wing/fin flap, per-vertex glow.
  function makeMaterial(timeUniform, glowUniform, opts, physical) {
    const THREE = root.THREE;
    const Cls = physical ? THREE.MeshPhysicalMaterial : THREE.MeshStandardMaterial;
    const mat = new Cls(Object.assign({ vertexColors: true, roughness: 0.45, metalness: 0.08, side: THREE.DoubleSide }, opts || {}));
    mat.onBeforeCompile = sh => {
      sh.uniforms.uTime = timeUniform;
      sh.uniforms.uGlow = glowUniform || { value: 1 };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec3 anim;\nattribute vec4 hip;\nattribute float glow;\nattribute float aPhase;\nuniform float uTime;\nvarying float vGlow;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          vGlow = glow;
          float ph = uTime + aPhase;
          if (anim.x > 0.001) {
            float st = ph * 7.0 + hip.w;
            float a = sin(st) * 0.55 * anim.x;
            vec2 d = transformed.xy - hip.xy; float c = cos(a), s = sin(a);
            transformed.xy = hip.xy + vec2(c * d.x - s * d.y, s * d.x + c * d.y);
            transformed.y += max(0.0, cos(st)) * 0.12 * anim.x;
          }
          transformed.z += sin(ph * 5.5 - transformed.x * 2.6) * anim.y * 0.2;
          if (abs(anim.z) > 0.001) {
            float a = sin(ph * 9.0) * 0.65 * sign(anim.z) * min(1.0, abs(anim.z) * 1.5);
            vec2 d = vec2(transformed.z - hip.z, transformed.y - hip.y); float c = cos(a), s = sin(a);
            vec2 r = vec2(c * d.x - s * d.y, s * d.x + c * d.y);
            transformed.z = hip.z + r.x; transformed.y = hip.y + r.y;
          }`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nuniform float uGlow;\nvarying float vGlow;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += min(vColor.rgb * vGlow * uGlow, vec3(1.25));');
    };
    return mat;
  }

  root.PrimordialCreatures = { build, prop, makeMaterial };
})(typeof self !== 'undefined' ? self : this);
