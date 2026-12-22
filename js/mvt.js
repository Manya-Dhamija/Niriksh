// Minimal Mapbox Vector Tile reader: just enough to pull lines of one layer out of a tile. No dependencies.

function reader(buf) {
  let i = 0;
  const varint = () => { let v = 0, m = 1, b; do { b = buf[i++]; v += (b & 0x7f) * m; m *= 128; } while (b & 0x80); return v; };
  const skip = (w) => { if (w === 0) varint(); else if (w === 1) i += 8; else if (w === 2) i += varint(); else if (w === 5) i += 4; else throw new Error('wire type ' + w); };
  return {
    get end() { return i >= buf.length; }, varint, skip,
    msg: () => { const n = varint(), s = buf.subarray(i, i + n); i += n; return s; },
    str: () => { const n = varint(), s = new TextDecoder().decode(buf.subarray(i, i + n)); i += n; return s; },
    packed: () => { const n = varint(), e = i + n, out = []; while (i < e) out.push(varint()); return out; },
    double: () => { const v = new DataView(buf.buffer, buf.byteOffset + i, 8).getFloat64(0, true); i += 8; return v; },
    float: () => { const v = new DataView(buf.buffer, buf.byteOffset + i, 4).getFloat32(0, true); i += 4; return v; },
  };
}
const zig = (n) => (n % 2 ? -(n + 1) / 2 : n / 2);
function value(buf) {
  const r = reader(buf); let v = null;
  while (!r.end) { const t = r.varint(), f = t >> 3, w = t & 7; if (f === 1) v = r.str(); else if (f === 2) v = r.float(); else if (f === 3) v = r.double(); else if (f === 4 || f === 5) v = r.varint(); else if (f === 6) v = zig(r.varint()); else if (f === 7) v = !!r.varint(); else r.skip(w); }
  return v;
}

/**
 * Lines from one layer of a tile, as arrays of [lon, lat].
 * keep(props) chooses features. z, x, y: the tile's address.
 */
export function lines(buf, layerName, keep, z, x, y) {
  const top = reader(buf), out = [], n = 2 ** z;
  while (!top.end) {
    const t = top.varint(); if (t >> 3 !== 3 || (t & 7) !== 2) { top.skip(t & 7); continue; }
    const L = reader(top.msg()), feats = [], keys = [], vals = []; let name = '', extent = 4096;
    while (!L.end) { const u = L.varint(), f = u >> 3; if (f === 1) name = L.str(); else if (f === 2) feats.push(L.msg()); else if (f === 3) keys.push(L.str()); else if (f === 4) vals.push(value(L.msg())); else if (f === 5) extent = L.varint(); else L.skip(u & 7); }
    if (name !== layerName) continue;
    const lon = (gx) => (x + gx / extent) / n * 360 - 180, lat = (gy) => Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + gy / extent) / n))) * 180 / Math.PI;
    for (const fb of feats) {
      const F = reader(fb); let tags = [], type = 0, geom = [];
      while (!F.end) { const u = F.varint(), f = u >> 3; if (f === 2) tags = F.packed(); else if (f === 3) type = F.varint(); else if (f === 4) geom = F.packed(); else F.skip(u & 7); }
      if (type !== 2) continue;
      const props = {}; for (let k = 0; k < tags.length; k += 2) props[keys[tags[k]]] = vals[tags[k + 1]];
      if (!keep(props)) continue;
      let cx = 0, cy = 0, cur = null;
      for (let k = 0; k < geom.length;) {
        const c = geom[k++], id = c & 7, cnt = c >> 3;
        for (let j = 0; j < cnt; j++) {
          if (id === 7) break;
          cx += zig(geom[k++]); cy += zig(geom[k++]);
          if (id === 1) { cur = []; out.push(cur); }
          cur.push([lon(cx), lat(cy)]);
        }
      }
    }
  }
  return out.filter((l) => l.length > 1);
}
