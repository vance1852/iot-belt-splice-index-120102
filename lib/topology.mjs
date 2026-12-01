// 换带拓扑：以换带前里程（oldChainage）为输入坐标，
// 输出换带后物理带段（material segment）与新环坐标（post）。
// 区间一律左闭右开，长度单位分米；cut 可跨零点。

export const TOL = 1e-9;

export const mod = (x, length) => ((x % length) + length) % length;

// 环形区间 [a,b) 的正向有符号长度，允许跨零点。
export function arcLength(a, b, length) {
  return mod(b - a, length);
}

export function advance(a, d, length) {
  return mod(a + d, length);
}

// 判断 x 是否落在环上 [a,b)（左闭右开，可跨零点）。
export function inArc(x, a, b, length) {
  const d = mod(x - a, length);
  return d >= -TOL && d < arcLength(a, b, length) - TOL;
}

export function buildTopology(loop, change, historical = []) {
  const oldLength = loop.length;
  const cutL = mod(change.cut[0], oldLength);
  const cutR = mod(change.cut[1], oldLength);
  const cutLen = arcLength(cutL, cutR, oldLength);
  const delta = change.newLength - cutLen;
  const newLength = oldLength + delta;
  const cutEndPost = mod(cutL + change.newLength, newLength);
  const wraps = cutR <= cutL; // 切除区间跨零点

  // 换带前里程 -> 换带后环坐标；切除段返回 null。
  // cutL 左侧保留带坐标不动；cutR 右侧保留带整体平移 delta（新件与切除长度之差）。
  function mapOldToPost(old) {
    const x = mod(old, oldLength);
    if (inArc(x, cutL, cutR, oldLength)) return null;
    if (!wraps) {
      return x < cutL ? x : mod(x + delta, newLength);
    }
    // 跨零点：切除 [cutL,oldLength)∪[0,cutR)，保留的中间段 [cutR,cutL) 整体平移到 cutR+delta 起。
    return mod(x + delta, newLength);
  }

  // 物理特征：保留的旧标记 + 两只新接头。
  const features = [];
  for (const [oldPos, code] of loop.marks) {
    const post = mapOldToPost(oldPos);
    if (post !== null) features.push({ kind: 'mark', code, post, old: mod(oldPos, oldLength) });
  }
  features.push({ kind: 'splice', id: change.splice[0], post: mod(cutL, newLength), old: cutL, newJoint: true });
  features.push({ kind: 'splice', id: change.splice[1], post: cutEndPost, old: cutR, newJoint: true });
  // 历史台账中的旧接头：保留段上的物理接头随带保留，切除段上的不重建。
  for (const h of historical) {
    if (h.surface !== 'joint') continue;
    const post = mapOldToPost(h.chainage);
    if (post === null) continue;
    const id = `join-old-${h.chainage}`;
    if (!features.some(f => f.kind === 'splice' && Math.abs(f.post - post) < TOL)) {
      features.push({ kind: 'splice', id, post, old: mod(h.chainage, oldLength), newJoint: false });
    }
  }
  features.sort((a, b) => a.post - b.post);

  // 物料段在新环上按坐标排序。非跨零点：保留L / 新件 / 保留R；
  // 跨零点切除：新件跨过零点，同一保留带被拆成首尾两块，按方位命名 L/R。
  const segments = [];
  const insertLo = mod(cutL, newLength);
  const insertHi = cutEndPost;
  const addRetained = (lo, hi) => {
    if (hi - lo <= TOL) return;
    const idx = segments.filter(s => s.material === 'retained').length;
    segments.push({
      id: idx === 0 ? 'retained-L' : 'retained-R',
      material: 'retained',
      postStart: lo,
      postEnd: hi,
      oldStart: null,
      oldEnd: null,
      containsChange: false,
    });
  };
  const addInsert = (lo, hi) => {
    if (hi - lo <= TOL) return;
    segments.push({ id: 'new-insert', material: 'new', postStart: lo, postEnd: hi, oldStart: null, oldEnd: null, containsChange: true });
  };

  if (!wraps) {
    addRetained(0, insertLo);
    addInsert(insertLo, insertHi);
    addRetained(insertHi, newLength);
  } else {
    addInsert(insertLo, newLength);
    addInsert(0, insertHi);
    addRetained(insertHi, insertLo);
  }
  segments.sort((a, b) => a.postStart - b.postStart);

  // 回填保留段的旧坐标范围。
  const ctx = { cutL, cutR, cutLen, delta, oldLength, newLength, wraps };
  for (const s of segments) {
    if (s.material === 'retained') {
      s.oldStart = postToOldRaw(s.postStart, ctx);
      s.oldEnd = postToOldRaw(mod(s.postEnd - TOL, newLength), ctx);
    }
  }

  return {
    oldLength, newLength, cutL, cutR, cutLen, delta, cutEndPost, wraps,
    headOffset: loop.headOffset,
    slipRange: loop.slipRange,
    mapOldToPost, features, segments,
  };
}

function postToOldRaw(post, ctx) {
  const { cutL, delta, oldLength, newLength, wraps } = ctx;
  const x = mod(post, newLength);
  if (!wraps) {
    if (x < cutL) return x;                 // 左保留段坐标不变
    return mod(x - delta, oldLength);       // 右保留段反平移
  }
  return mod(x - delta, oldLength);
}

export function segmentAt(topo, post) {
  const x = mod(post, topo.newLength);
  return topo.segments.find(s => x >= s.postStart - TOL && x < s.postEnd - TOL) ?? null;
}

// 不跨零点区间 [lo,hi) 覆盖到的物料段；接头边界点同时计入相邻段。
export function segmentsCovering(topo, lo, hi) {
  const out = new Set();
  for (let x = lo; x < hi - TOL; x += 0.5) {
    const s = segmentAt(topo, x);
    if (s) out.add(s.id);
  }
  for (const f of topo.features) {
    if (f.kind === 'splice' && f.post >= lo - TOL && f.post <= hi + TOL) {
      for (const s of topo.segments) {
        if (Math.abs(s.postStart - f.post) < TOL || Math.abs(s.postEnd - f.post) < TOL) out.add(s.id);
      }
    }
  }
  return [...out];
}

// 新环坐标 -> 换带前里程（新插段返回 null）。
export function postToOld(topo, post) {
  const s = segmentAt(topo, post);
  if (!s || s.material === 'new') return null;
  return postToOldRaw(post, topo);
}
