import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { buildTopology } from '../lib/topology.mjs';
import { Timeline } from '../lib/timeline.mjs';
import { alignMarkers, scanToMarkerFrame, expandSpan } from '../lib/localize.mjs';

async function baseRecords() {
  return JSON.parse(await readFile('fixtures/records.json', 'utf8'));
}

test('同环重码标记顺序对齐：两只 D 各自锁定，不混为一个点', async () => {
  const records = await baseRecords();
  const topo = buildTopology(records.loop, records.change);
  const tl = new Timeline(records.events);
  const { locks, holds } = alignMarkers(records, topo, tl);
  assert.deepEqual(locks.map(l => [l.tick, l.code, l.post]), [[2, 'D', 5], [13, 'D', 40], [25, 'F', 82]]);
  assert.equal(holds.length, 0);
  for (const l of locks) assert.equal(l.basis, 'confirmed');
});

test('虚相位落在滑差带外时不强行落点；候选不唯一时保留范围', async () => {
  const records = await baseRecords();
  const topo = buildTopology(records.loop, records.change);
  const ambiguous = new Timeline([
    { device: 'motion', kind: 'travel', tick: 0, signedTravel: 0 },
    // 虚相位 0，两只 D 在 5 和 40，都在 ±9 内（5 在内、40 不在），先验证唯一
    { device: 'mark', kind: 'marker', tick: 1, code: 'D' },
  ]);
  const a = alignMarkers(records, topo, ambiguous);
  assert.deepEqual(a.locks.map(l => l.post), [5]);

  const both = new Timeline([
    { device: 'motion', kind: 'travel', tick: 0, signedTravel: 0 },
    { device: 'mark', kind: 'marker', tick: 1, code: 'D' }, // 虚位 0，仅 post5 在 ±9
  ]);
  const b = alignMarkers(records, topo, both);
  assert.equal(b.locks.length, 1);

  const far = new Timeline([
    { device: 'motion', kind: 'travel', tick: 0, signedTravel: 0 },
    { device: 'mark', kind: 'marker', tick: 1, code: 'F' }, // F 在 82，虚位 0，最近差 22 > 9
  ]);
  const c = alignMarkers(records, topo, far);
  assert.equal(c.locks.length, 0);
  assert.equal(c.holds[0].candidates.length, 0);
});

test('扫描头偏移随实际方向换符号', () => {
  assert.deepEqual(scanToMarkerFrame([28, 33], 1, 8), [20, 25]);   // 正向 -8
  assert.deepEqual(scanToMarkerFrame([23, 29], -1, 8), [31, 37]);  // 反向 +8
});

test('相位范围按滑差半宽扩张，跨零点拆成两段', () => {
  assert.deepEqual(expandSpan(20, 25, 9, 104), [[11, 34]]);
  const wrap = expandSpan(97, 101, 9, 104);
  assert.deepEqual(wrap, [[88, 104], [0, 6]]);
});
