// 连续换带：在当前环（可能已换过一次）上再办理一次切除/接入。
// 输入的 change 按“当前环坐标”描述 cut；历史缺陷台账随当前拓扑接续，
// 已切除的旧缺陷保持 removed，不会因为再次换带而复活。
import { buildTopology } from './topology.mjs';

// 把旧拓扑上的 marks（当前环坐标）与 historical 缺陷搬到新一次换带的输入形态。
export function applyNextChange(currentTopo, currentHistorical, nextChange) {
  const loop = {
    length: currentTopo.newLength,
    headOffset: currentTopo.headOffset,
    slipRange: currentTopo.slipRange,
    marks: currentTopo.features
      .filter(f => f.kind === 'mark')
      .map(f => [f.post, f.code]),
  };

  const nextTopo = buildTopology(loop, nextChange, currentHistorical
    .filter(h => h.status === 'active')
    .map(h => ({ chainage: h.post, surface: h.surface, lift: h.lift, depth: h.depth })));

  // 历史缺陷再映射：active 的可能在本次被切除。
  const historical = currentHistorical.map(h => {
    if (h.status === 'removed') return h;
    const post = nextTopo.mapOldToPost(h.post);
    if (post === null) {
      return { ...h, status: 'removed', post: null, growth: null, note: '所在物理带段在后续换带中切除，不映射到新带' };
    }
    return { ...h, post, growth: null, note: null };
  });

  return { topo: nextTopo, historical, loop };
}
