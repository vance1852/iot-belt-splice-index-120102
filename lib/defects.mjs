// 历史缺陷接续：换带后保留段的旧缺陷不能消失；切除段不得映射到新带。
// 增长判定只在证据落点唯一（confirmed 或不歧义的 phase）时作出，
// 落点跨多物料/多接头 => 仅保留范围，不下增长结论。
import { TOL } from './topology.mjs';

export function mapHistorical(records, topo) {
  return records.historical.map(h => {
    const post = topo.mapOldToPost(h.chainage);
    if (post === null) {
      return { ...h, status: 'removed', post: null, note: '所在物理带段已随旧段切除，不映射到新带' };
    }
    return { ...h, status: 'active', post, growth: null, note: null };
  });
}

// 把已评估证据接到仍存续的历史缺陷上。
export function reconcileHistorical(defects, ledger) {
  for (const d of defects) {
    if (d.status !== 'active') continue;
    if (d.surface === 'joint') {
      const joint = Object.values(ledger.joints).find(j => Math.abs(j.post - d.post) < TOL);
      const hit = joint && joint.liftEvidence.length ? joint : null;
      if (!hit) {
        d.growth = null;
        d.note = '保留段旧接头，尚无合格张力下起翘复检读数';
        continue;
      }
      const ambiguous = hit.ambiguous;
      const latest = hit.liftEvidence.at(-1);
      if (ambiguous) {
        d.growth = null;
        d.note = '起翘读数可能来自另一接头（重码/滑差），范围保留，暂不判定增长';
      } else {
        d.growth = latest.value - d.lift;
        d.note = latest.over ? '已确证起翘超限，限制投用' : '已确证复检，未超限';
      }
    } else {
      const seg = Object.values(ledger.segments).find(s => d.post >= s.post[0] - TOL && d.post < s.post[1] - TOL);
      const covering = seg && seg.depthEvidence.length ? seg : null;
      if (!covering) {
        d.growth = null;
        d.note = '保留段旧伤痕，尚无无遮挡空载复检扫描';
        continue;
      }
      if (covering.ambiguous) {
        d.growth = null;
        d.note = '伤痕复检落点跨物料，范围保留，暂不判定增长';
      } else {
        const latest = covering.depthEvidence.at(-1);
        d.growth = latest.value - d.depth;
        d.note = latest.over ? '已确证伤痕加深超限，限制投用' : '已确证复检，未超限';
      }
    }
  }
  return defects;
}
