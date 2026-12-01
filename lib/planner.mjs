// 复检动作规划。
// 预算：turnWindow 限制本窗总行走（反向找标、正向等待都计入）；
// emptyTravel 只约束需要空载的覆盖层扫描行走。
// 纪律：已经可证的带段不为补编号重扫；不同对齐可能放行另一接头时保留范围。
import { arcLength, TOL } from './topology.mjs';

function nearestArc(from, to, length, dir) {
  const fwd = arcLength(from, to, length);
  return dir === -1 ? length - fwd : fwd;
}

export function planActions({ records, topo, timeline, alignment, ledger, requests }) {
  const { turnWindow, emptyTravel } = records.limits;
  const lastLock = alignment.locks.at(-1) ?? null;
  const origin = lastLock ? lastLock.post : 0;
  const direction = timeline.actualDirectionAt(Math.max(...timeline.events.map(e => e.tick), 0)) ?? 1;

  // 待办对象：只收仍受限/未消解的物理对象，已合格对象不再进计划；同一物理对象去重。
  const todos = [];
  const seen = new Set();
  for (const req of requests) {
    const target = resolveRequest(topo, ledger, req);
    if (!target || target.kind === 'removed') continue;
    const key = `${target.kind}:${target.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (target.kind === 'joint') {
      const j = ledger.joints[target.id];
      if (j && j.restricted) todos.push({ req, kind: 'joint', id: j.id, post: j.post, need: 'lift' });
    } else {
      const s = ledger.segments[target.id];
      if (s && s.restricted) todos.push({ req, kind: 'segment', id: s.id, post: (s.post[0] + s.post[1]) / 2, need: 'cover', span: s.post });
    }
  }

  const actions = [];
  const unreachable = [];
  const markerPosts = topo.features.filter(f => f.kind === 'mark').map(f => f.post);

  for (const todo of todos) {
    // 路径 A：低速反向找最近的标记重新锚定，再走到目标。
    const reverseMarker = nearestMark(origin, markerPosts, topo.newLength, -1);
    const reverseReach = nearestArc(origin, reverseMarker, topo.newLength, -1);
    const reverseLeg = nearestArc(reverseMarker, todo.post, topo.newLength, -1);
    const reverseTotal = reverseReach + reverseLeg;

    // 路径 B：继续正向，等待相隔标记依次经过后到目标。
    const forwardMarker = nearestMark(origin, markerPosts, topo.newLength, 1);
    const forwardReach = nearestArc(origin, forwardMarker, topo.newLength, 1);
    const forwardLeg = nearestArc(forwardMarker, todo.post, topo.newLength, 1);
    const forwardTotal = forwardReach + forwardLeg;

    // 覆盖层扫描所需空载长度 = 目标 span 宽度（须整段无遮挡）；
    // 起翘取证只需张力，不需要空载。找标/行走段一律计入停机窗、不计空载预算。
    const emptyNeeded = todo.need === 'cover' ? (todo.span[1] - todo.span[0]) : 0;
    const feasible = total => total <= turnWindow && (todo.need !== 'cover' ? true : emptyNeeded <= emptyTravel);

    const candidates = [];
    if (feasible(reverseTotal)) {
      candidates.push({ route: 'reverse-find-mark', cost: reverseTotal, via: reverseMarker, emptyNeeded });
    }
    if (feasible(forwardTotal)) {
      candidates.push({ route: 'forward-wait-marks', cost: forwardTotal, via: forwardMarker, emptyNeeded });
    }

    if (candidates.length === 0) {
      unreachable.push({
        todo,
        reason: todo.need === 'cover'
          ? `本停机窗无法安排：总行走窗 ${turnWindow}（需反向 ${reverseTotal}/正向 ${forwardTotal}），空载长度 ${emptyTravel}（该段需空载 ${emptyNeeded}）`
          : `本停机窗无法在行走窗 ${turnWindow} 内以规定张力复检（反向需 ${reverseTotal}，正向需 ${forwardTotal}）`,
        reverseCost: reverseTotal,
        forwardCost: forwardTotal,
        emptyNeeded,
      });
    } else {
      candidates.sort((a, b) => a.cost - b.cost);
      actions.push({
        todo,
        pick: candidates[0],
        alternatives: candidates.slice(1),
        evidence: todo.need === 'lift'
          ? '低速到位后保持 inspectTension 张力，接头过扫描头时取 lift；仅采信 actualDirection 回读'
          : '安排空载段覆盖目标 span，无 blur 通过扫描头取 depth；不得为补编号重扫已证带段',
      });
    }
  }

  // 保留范围：任何仍歧义的接头/带段，换带或打滑期间可能因另一处对齐而误放行。
  const holds = [];
  for (const j of Object.values(ledger.joints)) {
    if (j.ambiguous) holds.push({ kind: 'joint', id: j.id, post: j.post, reason: '起翘落点不唯一，另一处接头可能被误放行' });
  }
  for (const s of Object.values(ledger.segments)) {
    if (s.ambiguous) holds.push({ kind: 'segment', id: s.id, post: s.post, reason: '覆盖层读数跨物料，对齐变化可能误放行' });
  }

  return {
    origin,
    direction,
    budgets: { turnWindow, emptyTravel },
    actions,
    unreachable,
    holds,
  };
}

function nearestMark(from, posts, length, dir) {
  let best = null;
  let bestD = Infinity;
  for (const p of posts) {
    const d = nearestArc(from, p, length, dir);
    if (d <= TOL) continue; // 已在脚下的锚点不算“经过下一个标记”
    if (d < bestD) { bestD = d; best = p; }
  }
  return best ?? posts[0];
}

// 受理复检申请：允许给物理段 id、接头 id 或换带前里程点。
function resolveRequest(topo, ledger, req) {
  if (typeof req === 'string') {
    if (ledger.joints[req]) return { kind: 'joint', id: req };
    if (ledger.segments[req]) return { kind: 'segment', id: req };
    return null;
  }
  if (typeof req === 'object' && req.oldChainage !== undefined) {
    const post = topo.mapOldToPost(req.oldChainage);
    if (post === null) return { kind: 'removed', id: null };
    const s = topo.segments.find(x => post >= x.postStart - TOL && post < x.postEnd - TOL);
    return s ? { kind: 'segment', id: s.id } : null;
  }
  return null;
}
