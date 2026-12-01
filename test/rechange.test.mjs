import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInspection } from '../lib/engine.mjs';
import { applyNextChange } from '../lib/rechange.mjs';
import { buildTopology } from '../lib/topology.mjs';
import { mapHistorical } from '../lib/defects.mjs';

async function baseRecords() {
  return JSON.parse(await readFile('fixtures/records.json', 'utf8'));
}

test('连续换带：再次切除时保留段旧缺陷接续，被切除的不复活，新段不挂旧缺陷', async () => {
  const records = await baseRecords();
  const topo1 = buildTopology(records.loop, records.change, records.historical);
  const hist1 = mapHistorical(records, topo1);

  // 第二次换带：在当前环 [60,70) 切除 10 dm，接入 14 dm 新件。
  const next = { id: 'b3', cut: [60, 70], newLength: 14, splice: ['join-b3-L', 'join-b3-R'] };
  const { topo: topo2, historical: hist2 } = applyNextChange(topo1, hist1, next);

  assert.equal(topo2.newLength, 108); // 104 - 10 + 14
  // old@18 早已切除，状态保持 removed
  assert.equal(hist2.find(h => h.chainage === 18).status, 'removed');
  // old@8（post8）与 old@36（post40）不在切除区，仍然存续
  assert.equal(hist2.find(h => h.chainage === 8).status, 'active');
  assert.equal(hist2.find(h => h.chainage === 36).status, 'active');
  assert.equal(hist2.find(h => h.chainage === 36).post, 40); // 切除点 60 在其右侧，左保留段坐标不变
  // 位于切除区右侧的保留点整体平移 +4
  const rightPoint = applyNextChange(topo1, [{ chainage: 80, surface: 'cover', depth: 1, status: 'active', post: 80, growth: null, note: null }], next).historical[0];
  assert.equal(rightPoint.post, 84);
});

test('引擎接受 nextChanges：旧缺陷落在二次切除区时转为 removed', async () => {
  const records = await baseRecords();
  // 一次换带后 old@8 在 post8；二次切除 [4,12) 长 8，接入 10。
  records.nextChanges = [{ id: 'b3', cut: [4, 12], newLength: 10, splice: ['a', 'b'] }];
  const r = runInspection(records, []);
  assert.equal(r.topology.newLength, 106);
  assert.equal(r.rechanges.length, 1);
  const d8 = r.defects.find(d => d.chainage === 8);
  assert.equal(d8.status, 'removed');
  assert.equal(d8.post, null);
  // 已切除的 old@18 仍然 removed，没有被后续处理复活
  assert.equal(r.defects.find(d => d.chainage === 18).status, 'removed');
});
