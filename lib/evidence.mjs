// 证据引擎：逐拍扫描 -> 取证资格 -> 物理落点 -> 带段/接头台账。
// 起翘（joint）：须独立张力落在 inspectTension；
// 覆盖层（cover）：须无遮挡且完整落在生效空载区间；blur 不得作阴性证据。
import { segmentsCovering, TOL } from './topology.mjs';
import { scanToMarkerFrame, expandSpan, virtualToPost } from './localize.mjs';

function splicesInRange(topo, ranges) {
  return topo.features
    .filter(f => f.kind === 'splice')
    .filter(f => ranges.some(([lo, hi]) => f.post >= lo - TOL && f.post <= hi + TOL))
    .map(f => f.id);
}

function segmentsInRanges(topo, ranges) {
  const ids = new Set();
  for (const [lo, hi] of ranges) {
    for (const id of segmentsCovering(topo, lo, hi)) ids.add(id);
  }
  return [...ids];
}

export function evaluateScans(records, topo, timeline, alignment) {
  const headOffset = records.loop.headOffset;
  const limits = records.limits;
  const evidence = [];
  const rejected = [];

  for (const scan of timeline.scans()) {
    const direction = timeline.actualDirectionAt(scan.tick);
    const markerSpan = scanToMarkerFrame(scan.span, direction, headOffset);
    if (markerSpan === null) {
      rejected.push({
        tick: scan.tick, direction: null, rawSpan: scan.span, markerSpan: null,
        basis: 'phase', ranges: [], spliceIds: [], segmentIds: [],
        kind: scan.lift !== undefined ? 'lift' : 'depth',
        value: scan.lift ?? scan.depth,
        reason: '无 actualDirection 回读（setDirection 不等于实际倒向），扫描头帧符号不可定，不予采信',
      });
      continue;
    }
    const loc = localizeScan(scan, timeline, alignment, topo);

    // 相位范围：phase 级按滑差扩张；confirmed 级退化为原区间。
    const slip = loc.basis === 'confirmed' ? 0 : alignment.slip;
    const ranges = expandSpan(markerSpan[0], markerSpan[1], slip, topo.newLength);

    const base = {
      tick: scan.tick,
      direction,
      rawSpan: scan.span,
      markerSpan,
      basis: loc.basis,
      ranges,
      spliceIds: splicesInRange(topo, ranges),
      segmentIds: segmentsInRanges(topo, ranges),
    };

    if (scan.lift !== undefined) {
      const tq = timeline.tensionQualified(scan.tick, limits.inspectTension);
      if (!tq.ok) {
        rejected.push({ ...base, kind: 'lift', value: scan.lift, reason: tq.reason, tension: tq.tension });
        continue;
      }
      evidence.push({
        ...base,
        target: 'joint',
        metric: 'lift',
        value: scan.lift,
        limit: limits.maxLift,
        over: scan.lift > limits.maxLift,
        tension: tq.tension,
      });
    }

    if (scan.depth !== undefined) {
      const ce = timeline.coverExposureAt(scan.tick, scan.span, scan.blur);
      if (!ce.ok) {
        rejected.push({ ...base, kind: 'depth', value: scan.depth, reason: ce.reason });
        continue;
      }
      evidence.push({
        ...base,
        target: 'cover',
        metric: 'depth',
        value: scan.depth,
        limit: limits.maxDepth,
        over: scan.depth > limits.maxDepth,
      });
    }
  }

  return { evidence, rejected };
}

// 扫描本身不读码，始终是 phase 级；只有与标记锁同拍才可升级为 confirmed。
// 名义点取扫描区间中心的虚相位经校准后的物理坐标，markerFrame 区间再按滑差扩张。
function localizeScan(scan, timeline, alignment, topo) {
  const sameTick = alignment.locks.find(l => l.tick === scan.tick);
  if (sameTick) return { basis: 'confirmed', nominal: sameTick.post };
  const virtual = alignment.virtualOf(scan.tick);
  const { nominal, calibrated } = virtualToPost(alignment, virtual, topo.newLength);
  return { basis: 'phase', nominal, calibrated };
}

// 汇总每只接头、每段带的证据与可证状态。
export function buildLedger(topo, evidence, rejected) {
  const joints = {};
  for (const f of topo.features.filter(f => f.kind === 'splice')) {
    joints[f.id] = { id: f.id, post: f.post, newJoint: f.newJoint, liftEvidence: [], ambiguous: false, restricted: true, note: null };
  }
  const segments = {};
  for (const s of topo.segments) {
    segments[s.id] = { id: s.id, material: s.material, post: [s.postStart, s.postEnd], depthEvidence: [], ambiguous: false, restricted: true, note: null };
  }

  for (const e of evidence) {
    if (e.target === 'joint') {
      const ambiguous = e.spliceIds.length !== 1;
      for (const id of e.spliceIds) {
        joints[id].liftEvidence.push({ tick: e.tick, value: e.value, tension: e.tension, over: e.over, basis: e.basis, ambiguous });
        if (ambiguous) joints[id].ambiguous = true;
      }
    } else {
      const ambiguous = e.segmentIds.length !== 1;
      for (const id of e.segmentIds) {
        segments[id].depthEvidence.push({ tick: e.tick, value: e.value, over: e.over, basis: e.basis, ambiguous, ranges: e.ranges });
        if (ambiguous) segments[id].ambiguous = true;
      }
    }
  }

  // 可证判定：歧义读数不得对任一对象判超限，只保留范围；唯有落点唯一的读数能放行或判超。
  for (const j of Object.values(joints)) {
    const clean = j.liftEvidence.some(e => !e.ambiguous && !e.over);
    const confirmedOver = j.liftEvidence.some(e => !e.ambiguous && e.over);
    if (confirmedOver) {
      j.restricted = true;
      j.note = '已确证起翘超限，限制投用';
    } else if (j.ambiguous) {
      j.restricted = true;
      j.note = '起翘读数落点不唯一（可能来自另一接头），范围保留，暂不判超限';
    } else if (j.liftEvidence.length === 0) {
      j.restricted = true;
      j.note = '尚无合格张力下起翘取证';
    } else if (clean) {
      j.restricted = false;
      j.note = '已在规定张力下取证合格';
    }
  }
  for (const s of Object.values(segments)) {
    const clean = s.depthEvidence.some(e => !e.ambiguous && !e.over);
    const confirmedOver = s.depthEvidence.some(e => !e.ambiguous && e.over);
    if (confirmedOver) {
      s.restricted = true;
      s.note = '已确证覆盖层伤痕超限，限制投用';
    } else if (s.ambiguous) {
      s.restricted = true;
      s.note = '伤痕读数落点跨物料，范围保留，暂不判超限';
    } else if (s.depthEvidence.length === 0) {
      s.restricted = true;
      s.note = '尚无无遮挡空载覆盖扫描';
    } else if (clean) {
      s.restricted = false;
      s.note = '已取得无遮挡覆盖扫描且未超限';
    }
  }
  return { joints, segments };
}
