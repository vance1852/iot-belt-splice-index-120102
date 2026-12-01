import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTopology, segmentAt, postToOld } from '../lib/topology.mjs';
import { readFile } from 'node:fs/promises';

async function baseRecords() {
  return JSON.parse(await readFile('fixtures/records.json', 'utf8'));
}

test('切除段不映射到新带，保留段旧坐标按插段差平移', async () => {
  const records = await baseRecords();
  const topo = buildTopology(records.loop, records.change);
  assert.equal(topo.newLength, 104);
  assert.equal(topo.mapOldToPost(8), 8);          // 左保留段不动
  assert.equal(topo.mapOldToPost(18), null);      // 切除段内部
  assert.equal(topo.mapOldToPost(25), 29);        // 区间左闭右开：cutR 属保留右段，映射到新接头 R
  assert.equal(topo.mapOldToPost(36), 40);        // 右保留段 +4
  assert.equal(topo.mapOldToPost(78), 82);
  assert.deepEqual(topo.features.filter(f => f.kind === 'splice').map(f => f.post), [13, 29]);
  assert.equal(postToOld(topo, 20), null);        // 新插段不能反推旧里程
  assert.equal(postToOld(topo, 8), 8);
  assert.equal(postToOld(topo, 40), 36);
});

test('物料段：新件与两段保留带边界正确，跨零点换带也可计算', async () => {
  const records = await baseRecords();
  const topo = buildTopology(records.loop, records.change);
  assert.equal(segmentAt(topo, 12).id, 'retained-L');
  assert.equal(segmentAt(topo, 13).id, 'new-insert');
  assert.equal(segmentAt(topo, 28).id, 'new-insert');
  assert.equal(segmentAt(topo, 29).id, 'retained-R');

  // cut [90,10) 跨零点 = [90,100)∪[0,10)，长 20；新件 25 => 新环长 105
  const cross = buildTopology(
    { length: 100, headOffset: 8, slipRange: [-9, 9], marks: [] },
    { id: 'x', cut: [90, 10], newLength: 25, splice: ['a', 'b'] },
  );
  assert.equal(cross.newLength, 105);
  assert.equal(cross.mapOldToPost(95), null);  // 切除段内
  assert.equal(cross.mapOldToPost(5), null);   // 跨零点切除段内
  assert.equal(cross.mapOldToPost(50), 55);    // 保留段 +5
});
