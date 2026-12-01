// 复检引擎总装：资料 -> 拓扑 -> 时间线 -> 标记对齐 -> 证据台账 -> 历史接续 -> 动作规划 -> 交接报告。
import { buildTopology } from './topology.mjs';
import { Timeline } from './timeline.mjs';
import { alignMarkers } from './localize.mjs';
import { evaluateScans, buildLedger } from './evidence.mjs';
import { mapHistorical, reconcileHistorical } from './defects.mjs';
import { planActions } from './planner.mjs';
import { applyNextChange } from './rechange.mjs';

export function runInspection(records, requests = []) {
  let topo = buildTopology(loopOf(records), records.change, records.historical ?? []);
  let historical = mapHistorical(records, topo);

  // 连续换带：后续 change 按当前环坐标描述，逐次切除/接入。
  const rechanges = [];
  for (const next of records.nextChanges ?? []) {
    const moved = applyNextChange(topo, historical, next);
    topo = moved.topo;
    historical = moved.historical;
    rechanges.push({ id: next.id, newLength: topo.newLength, segments: topo.segments.length });
  }

  const timeline = new Timeline(records.events);
  const alignment = alignMarkers(records, topo, timeline);
  const { evidence, rejected } = evaluateScans(records, topo, timeline, alignment);
  const ledger = buildLedger(topo, evidence, rejected);
  const defects = reconcileHistorical(historical, ledger);
  const plan = planActions({ records, topo, timeline, alignment, ledger, requests });

  return {
    topology: summarizeTopology(topo),
    rechanges,
    alignment: {
      confirmed: alignment.locks,
      unresolved: alignment.holds,
    },
    evidence,
    rejected,
    ledger,
    defects,
    plan,
    handoff: buildHandoff(topo, ledger, defects, plan),
  };
}

function loopOf(records) {
  return records.loop;
}

function summarizeTopology(topo) {
  return {
    oldLength: topo.oldLength,
    newLength: topo.newLength,
    cut: [topo.cutL, topo.cutR],
    insert: [topo.cutL, topo.cutEndPost],
    segments: topo.segments.map(({ id, material, postStart, postEnd }) => ({ id, material, post: [postStart, postEnd] })),
    splices: topo.features.filter(f => f.kind === 'splice').map(f => ({ id: f.id, post: f.post })),
    retainedMarks: topo.features.filter(f => f.kind === 'mark').map(f => ({ code: f.code, post: f.post, old: f.old })),
  };
}

function buildHandoff(topo, ledger, defects, plan) {
  const injuries = defects.map(d => {
    if (d.status === 'removed') {
      return { id: `old@${d.chainage}`, surface: d.surface, status: 'removed', growth: null, restricted: false, note: d.note };
    }
    return {
      id: `old@${d.chainage}`,
      surface: d.surface,
      post: d.post,
      status: d.status,
      growth: d.growth,
      restricted: d.note ? d.note.includes('限制') || d.growth === null : true,
      note: d.note,
    };
  });

  const restrictedSegments = Object.values(ledger.segments).filter(s => s.restricted).map(s => ({ id: s.id, post: s.post, note: s.note }));
  const restrictedJoints = Object.values(ledger.joints).filter(j => j.restricted).map(j => ({ id: j.id, post: j.post, note: j.note }));

  return {
    injuries,
    restrictedJoints,
    restrictedSegments,
    heldRanges: plan.holds,
    clearToUse: [...Object.values(ledger.segments), ...Object.values(ledger.joints)].filter(x => !x.restricted).map(x => x.id),
  };
}
