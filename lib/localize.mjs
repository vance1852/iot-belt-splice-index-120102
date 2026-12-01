// 定位与对齐。
// 两级证据纪律：
//  - 标记头实扫对上物理标记 => basis='confirmed'，已确证的接头/带段跨越；
//  - 仅由编码器有符号里程推得 => basis='phase'，并按 slipRange 保留相位范围。
// 同一环内重码（如两只 'D'）允许同时存在：候选不唯一时不强行落点，保留范围。
import { mod, TOL } from './topology.mjs';

// 一次标记实扫可对上的物理标记候选：编码相同且虚相位与物理位置的环形最近差落在 slipRange 内。
function markerCandidates(features, code, virtualPos, slip, length) {
  return features
    .filter(f => f.kind === 'mark' && f.code === code)
    .filter(f => {
      const d = mod(f.post - virtualPos + length / 2, length) - length / 2;
      return Math.abs(d) <= slip + TOL;
    })
    .map(f => f.post);
}

// 顺序求解标记对齐，并建立“虚相位（首帧原点 + signedTravel）-> 物理 post”的偏移校准。
// 每确认一个标记就用该拍的 (virtual, post) 刷新校准；候选不唯一则保留为 hold。
export function alignMarkers(records, topo, timeline) {
  const slip = records.loop.slipRange[1];
  const markerEvents = timeline.markers();
  const locks = [];
  const holds = [];

  const virtualOf = tick => {
    const t = timeline.travelAt(tick);
    return mod(t === null ? 0 : t, topo.newLength);
  };

  let calibration = null; // 首次锁定建立的 {virtual, post} 恒定相位偏移，后续锁仅验证一致性

  for (const ev of markerEvents) {
    const virtual = virtualOf(ev.tick);
    // 已校准则在物理名义点邻域找候选；未校准则直接用虚相位。
    const probe = calibration ? mod(calibration.post + (virtual - calibration.virtual), topo.newLength) : virtual;
    const candidates = [...new Set(markerCandidates(topo.features, ev.code, probe, slip, topo.newLength))];
    if (candidates.length === 1) {
      const [post] = candidates;
      locks.push({ tick: ev.tick, code: ev.code, post, virtual, basis: 'confirmed' });
      if (calibration === null) calibration = { virtual, post };
    } else {
      holds.push({ tick: ev.tick, code: ev.code, candidates, virtual, probe });
    }
  }
  return { locks, holds, slip, calibration, virtualOf };
}

// 已校准虚相位 -> 名义物理点；未校准则虚相位即名义点（loose，全程靠滑差带兜底）。
export function virtualToPost(alignment, virtual, length) {
  if (!alignment.calibration) return { nominal: mod(virtual, length), calibrated: false };
  const { virtual: v0, post: p0 } = alignment.calibration;
  return { nominal: mod(p0 + (virtual - v0), length), calibrated: true };
}

// 扫描头在标记头下游 headOffset；安装偏移随实际运动方向换符号。
// setDirection 请求不采信；没有 actualDirection 回读时不得猜方向，返回 null 由上层拒收。
export function scanToMarkerFrame(rawSpan, direction, headOffset) {
  if (direction !== 1 && direction !== -1) return null;
  const shift = (direction === -1 ? 1 : -1) * headOffset;
  return [rawSpan[0] + shift, rawSpan[1] + shift];
}

// 任一事件时刻的定位：标记锁同拍为 confirmed，否则为带滑差的 phase 范围。
export function localize(tick, timeline, alignment, topo) {
  const { locks, slip } = alignment;
  const sameTickLock = locks.find(l => l.tick === tick);
  if (sameTickLock) {
    return { basis: 'confirmed', nominal: sameTickLock.post, lo: sameTickLock.post, hi: sameTickLock.post, lock: sameTickLock };
  }
  const virtual = alignment.virtualOf(tick);
  const { nominal } = virtualToPost(alignment, virtual, topo.newLength);
  return {
    basis: 'phase',
    nominal,
    lo: mod(nominal - slip, topo.newLength),
    hi: mod(nominal + slip, topo.newLength),
    calibrated: alignment.calibration !== null,
  };
}

// 环形区间按 slip 向两侧扩张，返回不跨零点的若干 [lo,hi) 段（新环坐标）。
export function expandSpan(lo, hi, slip, length) {
  const out = [];
  const a = mod(lo - slip, length);
  const b = mod(hi + slip, length);
  if (a <= b) out.push([a, b]);
  else {
    out.push([a, length]);
    out.push([0, b]);
  }
  return out;
}
