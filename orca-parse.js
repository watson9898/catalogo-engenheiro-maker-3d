// Leitura de arquivos 3D: .stl (binario/ASCII com calculo automatico + previa 3D), .gcode.3mf / .3mf e .gcode
(function (root) {
  'use strict';

  const MSG_FATIAR = 'Este arquivo .3mf ainda nao foi fatiado. No Bambu Studio, exporte como .gcode.3mf, envie o .stl ou digite peso e tempo a mao.';

  function parseDuration(s) {
    let h = 0, ok = false;
    const re = /(\d+(?:\.\d+)?)\s*([dhms])/gi;
    let m;
    while ((m = re.exec(String(s)))) {
      ok = true;
      const v = parseFloat(m[1]);
      h += { d: 24, h: 1, m: 1 / 60, s: 1 / 3600 }[m[2].toLowerCase()] * v;
    }
    return ok ? h : 0;
  }

  async function inflateRaw(bytes) {
    const ds = new DecompressionStream('deflate-raw');
    const stream = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }

  function bytesToBase64(u8) {
    if (typeof Buffer !== 'undefined') return Buffer.from(u8).toString('base64');
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < u8.length; i += chunk) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    }
    return btoa(bin);
  }

  // le uma entrada do zip pelo diretorio central (sem dependencias)
  function zipIndex(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf);
    let eocd = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 65557); i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Nao consegui ler este arquivo. Ele parece corrompido ou nao e um .3mf.');
    const n = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const entries = {};
    const dec = new TextDecoder();
    for (let k = 0; k < n && p + 46 <= buf.byteLength; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      const off = dv.getUint32(p + 42, true);
      const name = dec.decode(u8.subarray(p + 46, p + 46 + nl));
      entries[name] = { method, csize, off };
      p += 46 + nl + xl + cl;
    }
    return entries;
  }

  async function readZipBytes(buf, entries, name) {
    const e = entries[name];
    if (!e) return null;
    const dv = new DataView(buf);
    const start = e.off + 30 + dv.getUint16(e.off + 26, true) + dv.getUint16(e.off + 28, true);
    const raw = new Uint8Array(buf, start, e.csize);
    const data = e.method === 0 ? raw : e.method === 8 ? await inflateRaw(raw) : null;
    if (!data) throw new Error('Formato de compressao nao suportado neste arquivo.');
    return data;
  }

  async function readZipEntry(buf, entries, name) {
    const data = await readZipBytes(buf, entries, name);
    return data ? new TextDecoder().decode(data) : null;
  }

  async function extract3mfPreview(buf, entries) {
    const candidates = [
      'Metadata/plate_1.png',
      'Metadata/plate_1_small.png',
      'Auxiliaries/.thumbnails/thumbnail_3mf.png',
    ];
    let found = candidates.find(c => entries[c]);
    if (!found) {
      found = Object.keys(entries).find(k => /\.(png|jpe?g)$/i.test(k) && /plate_1|thumb|preview/i.test(k));
    }
    if (!found) return null;
    try {
      const bytes = await readZipBytes(buf, entries, found);
      if (!bytes || !bytes.length) return null;
      const mime = /\.jpe?g$/i.test(found) ? 'image/jpeg' : 'image/png';
      return 'data:' + mime + ';base64,' + bytesToBase64(bytes);
    } catch (e) {
      return null;
    }
  }

  function attr(tag, key) {
    const m = new RegExp('\\b' + key + '="([^"]*)"').exec(tag);
    return m ? m[1] : '';
  }

  function fromSliceInfo(xml) {
    const plates = xml.match(/<plate>[\s\S]*?<\/plate>/g) || [];
    let gramas = 0, seg = 0, placas = 0;
    const fil = {};
    for (const p of plates) {
      const meta = k => { const m = new RegExp('key="' + k + '"\\s+value="([^"]*)"').exec(p); return m ? parseFloat(m[1]) : 0; };
      const w = meta('weight'), t = meta('prediction');
      if (!w && !t) continue;
      placas++; gramas += w; seg += t;
      for (const f of p.match(/<filament\b[^>]*>/g) || []) {
        const key = attr(f, 'type') + attr(f, 'color');
        fil[key] = fil[key] || { tipo: attr(f, 'type') || 'Filamento', cor: attr(f, 'color'), gramas: 0 };
        fil[key].gramas += parseFloat(attr(f, 'used_g')) || 0;
      }
    }
    if (!placas) return null;
    return { gramas: Math.round(gramas * 100) / 100, horas: seg / 3600, placas, filamentos: Object.values(fil) };
  }

  function fromGcodeText(t) {
    const num = re => { const m = re.exec(t); return m ? parseFloat(m[1]) : 0; };
    const gramas = num(/total filament weight \[g\]\s*:\s*([\d.]+)/i) || num(/filament used \[g\]\s*=\s*([\d.]+)/i) ||
      num(/total filament used \[g\]\s*=\s*([\d.]+)/i);
    const tm = /model printing time:\s*([^;\n]+)/i.exec(t) || /estimated printing time[^=\n]*=\s*([^\n]+)/i.exec(t);
    const horas = tm ? parseDuration(tm[1]) : 0;
    if (!gramas || !horas) throw new Error('Nao encontrei o peso ou o tempo dentro deste G-code. Digite os valores a mao.');
    return { gramas, horas, placas: 1, filamentos: [] };
  }

  // ---------- STL (binario + ASCII) ----------
  function isBinaryStl(buf) {
    if (buf.byteLength < 84) return false;
    const dv = new DataView(buf);
    const triCount = dv.getUint32(80, true);
    if (triCount > 0 && 84 + triCount * 50 === buf.byteLength) return true;
    const head = new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(256, buf.byteLength)));
    if (/^\s*solid\b/i.test(head) && /facet\s+normal|vertex\s+/i.test(head)) return false;
    return triCount > 0 && 84 + triCount * 50 <= buf.byteLength;
  }

  function renderStlPreview(tris, b) {
    if (typeof document === 'undefined' || !tris.length) return null;
    try {
      const W = 640, H = 460;
      const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const ctx = cv.getContext('2d');
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, '#2A241E'); bg.addColorStop(1, '#191511');
      ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

      const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2, cz = (b.minZ + b.maxZ) / 2;
      const span = Math.max(b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ, 1);
      const yaw = 0.65, pitch = 0.45;
      const cyw = Math.cos(yaw), syw = Math.sin(yaw), cph = Math.cos(pitch), sph = Math.sin(pitch);
      const scale = Math.min(W, H) * 0.64 / span;

      const proj = (x, y, z) => {
        const dx = x - cx, dy = y - cy, dz = z - cz;
        const rx = dx * cyw - dy * syw;
        const ry = dx * syw + dy * cyw;
        const py = ry * sph - dz * cph;
        const pz = ry * cph + dz * sph;
        return [W / 2 + rx * scale, H / 2 + py * scale, pz];
      };

      const lx = 0.45, ly = -0.6, lz = 0.66;
      const list = [];
      for (let i = 0; i < tris.length; i += 9) {
        const x1 = tris[i], y1 = tris[i + 1], z1 = tris[i + 2];
        const x2 = tris[i + 3], y2 = tris[i + 4], z2 = tris[i + 5];
        const x3 = tris[i + 6], y3 = tris[i + 7], z3 = tris[i + 8];
        const ux = x2 - x1, uy = y2 - y1, uz = z2 - z1;
        const vx = x3 - x1, vy = y3 - y1, vz = z3 - z1;
        let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const nl = Math.hypot(nx, ny, nz) || 1;
        nx /= nl; ny /= nl; nz /= nl;
        // gira normal junto com o modelo
        const rnx = nx * cyw - ny * syw;
        const rny = nx * syw + ny * cyw;
        const pny = rny * sph - nz * cph;
        const pnz = rny * cph + nz * sph;
        const light = Math.max(0.22, Math.min(1, Math.abs(rnx * lx + pny * ly + pnz * lz) * 0.8 + 0.22));
        const p1 = proj(x1, y1, z1), p2 = proj(x2, y2, z2), p3 = proj(x3, y3, z3);
        list.push({ p1, p2, p3, z: (p1[2] + p2[2] + p3[2]) / 3, l: light });
      }
      list.sort((a, b2) => a.z - b2.z);

      for (let i = 0; i < list.length; i++) {
        const t = list[i];
        const r = Math.round(238 * t.l), g = Math.round(168 * t.l), bl = Math.round(74 * t.l);
        ctx.fillStyle = `rgb(${r},${g},${bl})`;
        ctx.beginPath();
        ctx.moveTo(t.p1[0], t.p1[1]);
        ctx.lineTo(t.p2[0], t.p2[1]);
        ctx.lineTo(t.p3[0], t.p3[1]);
        ctx.closePath();
        ctx.fill();
      }
      return cv.toDataURL('image/png');
    } catch (e) {
      return null;
    }
  }

  const MATERIALS = {
    PLA:  { nome: 'PLA',  densidade: 1.24, gPorHora: 36 },
    PETG: { nome: 'PETG', densidade: 1.27, gPorHora: 28 },
    ABS:  { nome: 'ABS',  densidade: 1.04, gPorHora: 30 },
    TPU:  { nome: 'TPU',  densidade: 1.21, gPorHora: 16 },
  };

  function estimateFromGeometry(volCm3, areaCm2, opts) {
    const o = opts || {};
    const infill = Math.max(0, Math.min(100, o.infillPct != null ? Number(o.infillPct) : 15)) / 100;
    const mat = MATERIALS[o.material] || MATERIALS.PLA;
    const wallVol = areaCm2 * 0.12; // ~1,2 mm de paredes/topo/base
    const interior = Math.max(0, volCm3 - wallVol);
    const effectiveVol = volCm3 > 0 ? Math.min(volCm3, wallVol + interior * infill) : areaCm2 * 0.12;
    const gramas = Math.max(1, Math.round(effectiveVol * mat.densidade * 100) / 100);
    // Bambu Lab A1: taxa por material + ~7 min calibracao/aquecimento
    const horas = Math.max(0.15, Math.round((gramas / mat.gPorHora + 0.12) * 100) / 100);
    return { gramas, horas };
  }

  function parseStl(buf, opts) {
    let vol6 = 0, area = 0, triCount = 0;
    const b = { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
    const sample = [];
    let step = 1;

    const addTri = (x1, y1, z1, x2, y2, z2, x3, y3, z3, idx) => {
      if (x1 < b.minX) b.minX = x1; if (x1 > b.maxX) b.maxX = x1;
      if (y1 < b.minY) b.minY = y1; if (y1 > b.maxY) b.maxY = y1;
      if (z1 < b.minZ) b.minZ = z1; if (z1 > b.maxZ) b.maxZ = z1;
      if (x2 < b.minX) b.minX = x2; if (x2 > b.maxX) b.maxX = x2;
      if (y2 < b.minY) b.minY = y2; if (y2 > b.maxY) b.maxY = y2;
      if (z2 < b.minZ) b.minZ = z2; if (z2 > b.maxZ) b.maxZ = z2;
      if (x3 < b.minX) b.minX = x3; if (x3 > b.maxX) b.maxX = x3;
      if (y3 < b.minY) b.minY = y3; if (y3 > b.maxY) b.maxY = y3;
      if (z3 < b.minZ) b.minZ = z3; if (z3 > b.maxZ) b.maxZ = z3;

      // volume assinado do tetraedro (mm3 * 6)
      vol6 += x1 * (y2 * z3 - z2 * y3) - y1 * (x2 * z3 - z2 * x3) + z1 * (x2 * y3 - y2 * x3);
      // area do triangulo (mm2)
      const ux = x2 - x1, uy = y2 - y1, uz = z2 - z1;
      const vx = x3 - x1, vy = y3 - y1, vz = z3 - z1;
      const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      area += 0.5 * Math.hypot(cx, cy, cz);

      if (idx % step === 0 && sample.length < 135000) {
        sample.push(x1, y1, z1, x2, y2, z2, x3, y3, z3);
      }
      triCount++;
    };

    if (isBinaryStl(buf)) {
      const dv = new DataView(buf);
      const n = dv.getUint32(80, true);
      const maxN = Math.min(n, Math.floor((buf.byteLength - 84) / 50));
      step = Math.max(1, Math.ceil(maxN / 14000));
      let off = 84;
      for (let i = 0; i < maxN; i++, off += 50) {
        addTri(
          dv.getFloat32(off + 12, true), dv.getFloat32(off + 16, true), dv.getFloat32(off + 20, true),
          dv.getFloat32(off + 24, true), dv.getFloat32(off + 28, true), dv.getFloat32(off + 32, true),
          dv.getFloat32(off + 36, true), dv.getFloat32(off + 40, true), dv.getFloat32(off + 44, true),
          i
        );
      }
    } else {
      const text = new TextDecoder().decode(new Uint8Array(buf));
      const re = /vertex\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)\s+([-+]?\d*\.?\d+(?:[eE][-+]?\d+)?)/gi;
      const verts = [];
      let m;
      while ((m = re.exec(text))) {
        verts.push(parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3]));
      }
      const n = Math.floor(verts.length / 9);
      step = Math.max(1, Math.ceil(n / 14000));
      for (let i = 0; i < n; i++) {
        const k = i * 9;
        addTri(verts[k], verts[k + 1], verts[k + 2], verts[k + 3], verts[k + 4], verts[k + 5], verts[k + 6], verts[k + 7], verts[k + 8], i);
      }
    }

    if (!triCount) throw new Error('Nao consegui ler os triangulos deste arquivo .stl.');
    const volCm3 = Math.abs(vol6) / 6000;
    const areaCm2 = area / 100;
    const dim = {
      x: Math.round((b.maxX - b.minX) * 10) / 10,
      y: Math.round((b.maxY - b.minY) * 10) / 10,
      z: Math.round((b.maxZ - b.minZ) * 10) / 10,
    };
    const est = estimateFromGeometry(volCm3, areaCm2, opts);
    const previewDataUrl = renderStlPreview(sample, b);
    return {
      gramas: est.gramas, horas: est.horas, placas: 1, filamentos: [], origem: 'stl', estimado: true,
      dim, volCm3: Math.round(volCm3 * 10) / 10, areaCm2: Math.round(areaCm2 * 10) / 10, previewDataUrl,
    };
  }

  // Leitura de malha 3D de arquivos .3mf nao fatiados (3D/*.model)
  async function parse3mfMesh(buf, entries, existingPreview, opts) {
    const modelKeys = Object.keys(entries).filter(k => /\.model$/i.test(k));
    if (!modelKeys.length) return null;
    let vol6 = 0, area = 0, triCount = 0;
    const b = { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
    const sample = [];
    const vRe = /<vertex\b[^>]*x="([^"]+)"[^>]*y="([^"]+)"[^>]*z="([^"]+)"/gi;
    const tRe = /<triangle\b[^>]*v1="(\d+)"[^>]*v2="(\d+)"[^>]*v3="(\d+)"/gi;

    for (const key of modelKeys) {
      const xml = await readZipEntry(buf, entries, key);
      if (!xml || !xml.includes('<triangle')) continue;
      const meshes = xml.match(/<mesh\b[\s\S]*?<\/mesh>/gi) || [xml];
      for (const mesh of meshes) {
        const verts = [];
        vRe.lastIndex = 0;
        let vm;
        while ((vm = vRe.exec(mesh))) {
          verts.push(parseFloat(vm[1]), parseFloat(vm[2]), parseFloat(vm[3]));
        }
        if (!verts.length) continue;
        const tris = [];
        tRe.lastIndex = 0;
        let tm;
        while ((tm = tRe.exec(mesh))) {
          tris.push(parseInt(tm[1], 10), parseInt(tm[2], 10), parseInt(tm[3], 10));
        }
        const n = Math.floor(tris.length / 3);
        const step = Math.max(1, Math.ceil(n / 12000));
        for (let i = 0; i < n; i++) {
          const i1 = tris[i * 3] * 3, i2 = tris[i * 3 + 1] * 3, i3 = tris[i * 3 + 2] * 3;
          if (i1 + 2 >= verts.length || i2 + 2 >= verts.length || i3 + 2 >= verts.length) continue;
          const x1 = verts[i1], y1 = verts[i1 + 1], z1 = verts[i1 + 2];
          const x2 = verts[i2], y2 = verts[i2 + 1], z2 = verts[i2 + 2];
          const x3 = verts[i3], y3 = verts[i3 + 1], z3 = verts[i3 + 2];
          if (x1 < b.minX) b.minX = x1; if (x1 > b.maxX) b.maxX = x1;
          if (y1 < b.minY) b.minY = y1; if (y1 > b.maxY) b.maxY = y1;
          if (z1 < b.minZ) b.minZ = z1; if (z1 > b.maxZ) b.maxZ = z1;
          if (x2 < b.minX) b.minX = x2; if (x2 > b.maxX) b.maxX = x2;
          if (y2 < b.minY) b.minY = y2; if (y2 > b.maxY) b.maxY = y2;
          if (z2 < b.minZ) b.minZ = z2; if (z2 > b.maxZ) b.maxZ = z2;
          if (x3 < b.minX) b.minX = x3; if (x3 > b.maxX) b.maxX = x3;
          if (y3 < b.minY) b.minY = y3; if (y3 > b.maxY) b.maxY = y3;
          if (z3 < b.minZ) b.minZ = z3; if (z3 > b.maxZ) b.maxZ = z3;
          vol6 += x1 * (y2 * z3 - z2 * y3) - y1 * (x2 * z3 - z2 * x3) + z1 * (x2 * y3 - y2 * x3);
          const ux = x2 - x1, uy = y2 - y1, uz = z2 - z1;
          const vx = x3 - x1, vy = y3 - y1, vz = z3 - z1;
          const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
          area += 0.5 * Math.hypot(cx, cy, cz);
          if (i % step === 0 && sample.length < 135000) sample.push(x1, y1, z1, x2, y2, z2, x3, y3, z3);
          triCount++;
        }
      }
    }
    if (!triCount) return null;
    const volCm3 = Math.abs(vol6) / 6000;
    const areaCm2 = area / 100;
    const dim = {
      x: Math.round((b.maxX - b.minX) * 10) / 10,
      y: Math.round((b.maxY - b.minY) * 10) / 10,
      z: Math.round((b.maxZ - b.minZ) * 10) / 10,
    };
    const est = estimateFromGeometry(volCm3, areaCm2, opts);
    const previewDataUrl = existingPreview || renderStlPreview(sample, b);
    return {
      gramas: est.gramas, horas: est.horas, placas: 1, filamentos: [], origem: '3mf-mesh', estimado: true,
      dim, volCm3: Math.round(volCm3 * 10) / 10, areaCm2: Math.round(areaCm2 * 10) / 10, previewDataUrl,
    };
  }

  async function extract3mfDim(buf, entries) {
    const modelKeys = Object.keys(entries).filter(k => /\.model$/i.test(k));
    if (!modelKeys.length) return null;
    const b = { minX: Infinity, minY: Infinity, minZ: Infinity, maxX: -Infinity, maxY: -Infinity, maxZ: -Infinity };
    const vRe = /<vertex\b[^>]*x="([^"]+)"[^>]*y="([^"]+)"[^>]*z="([^"]+)"/gi;
    let found = false;
    for (const key of modelKeys) {
      const xml = await readZipEntry(buf, entries, key);
      if (!xml || !xml.includes('<vertex')) continue;
      vRe.lastIndex = 0;
      let vm;
      while ((vm = vRe.exec(xml))) {
        const x = parseFloat(vm[1]), y = parseFloat(vm[2]), z = parseFloat(vm[3]);
        if (!isFinite(x) || !isFinite(y) || !isFinite(z)) continue;
        if (x < b.minX) b.minX = x; if (x > b.maxX) b.maxX = x;
        if (y < b.minY) b.minY = y; if (y > b.maxY) b.maxY = y;
        if (z < b.minZ) b.minZ = z; if (z > b.maxZ) b.maxZ = z;
        found = true;
      }
    }
    if (!found) return null;
    return {
      x: Math.round((b.maxX - b.minX) * 10) / 10,
      y: Math.round((b.maxY - b.minY) * 10) / 10,
      z: Math.round((b.maxZ - b.minZ) * 10) / 10,
    };
  }

  async function readPrintFile(name, buf, opts) {
    let lower = String(name).toLowerCase();
    // sem extensao conhecida (alguns seletores do Android): reconhece pelo conteudo
    if (!/\.(3mf|gcode|stl|obj|step|stp)$/.test(lower)) {
      const h = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
      if (h[0] === 0x50 && h[1] === 0x4b) lower += '.3mf';
      else if (/^\s*(;|G\d|M\d)/.test(new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(64, buf.byteLength))))) lower += '.gcode';
      else if (isBinaryStl(buf) || /^\s*solid\b/i.test(new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(64, buf.byteLength))))) lower += '.stl';
    }
    if (/\.(obj|step|stp)$/.test(lower)) throw new Error('Converta para .stl ou .gcode.3mf, ou digite o peso e o tempo a mao.');
    if (lower.endsWith('.stl')) return parseStl(buf, opts);
    if (lower.endsWith('.gcode')) {
      const u8 = new Uint8Array(buf), N = 262144, dec = new TextDecoder();
      const text = u8.length <= 2 * N ? dec.decode(u8) : dec.decode(u8.subarray(0, N)) + '\n' + dec.decode(u8.subarray(u8.length - N));
      return Object.assign(fromGcodeText(text), { origem: 'gcode' });
    }
    if (!lower.endsWith('.3mf')) throw new Error('Envie um arquivo .stl, .gcode.3mf, .3mf ou .gcode.');
    const entries = zipIndex(buf);
    const previewDataUrl = await extract3mfPreview(buf, entries);
    const si = await readZipEntry(buf, entries, 'Metadata/slice_info.config');
    const r = si && fromSliceInfo(si);
    if (r) {
      const dim = await extract3mfDim(buf, entries).catch(() => null);
      return Object.assign(r, { origem: '3mf', previewDataUrl, dim });
    }
    const g = Object.keys(entries).find(n => /^Metadata\/plate_\d+\.gcode$/.test(n));
    if (g) {
      const dim = await extract3mfDim(buf, entries).catch(() => null);
      return Object.assign(fromGcodeText(await readZipEntry(buf, entries, g)), { origem: '3mf', previewDataUrl, dim });
    }
    const mesh = await parse3mfMesh(buf, entries, previewDataUrl, opts);
    if (mesh) return mesh;
    throw new Error(MSG_FATIAR);
  }

  const api = { readPrintFile, parseDuration, parseStl, estimateFromGeometry, MATERIALS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Parse = api;
})(this);
