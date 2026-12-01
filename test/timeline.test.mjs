import test from 'node:test';
import assert from 'node:assert/strict';
import { Timeline } from '../lib/timeline.mjs';

const events = [
  { device: 'motion', kind: 'actualDirection', tick: 0, value: 1 },
  { device: 'motor', kind: 'setDirection', tick: 15, value: -1 },
  { device: 'tension', kind: 'read', tick: 16, value: 25 }, // 晚到记录
  { device: 'scan', kind: 'scan', tick: 17, span: [28, 33], blur: true, lift: 5 },
  { device: 'motion', kind: 'actualDirection', tick: 21, value: -1 },
  { device: 'deck', kind: 'emptyBelt', tick: 22, span: [20, 33] },
  { device: 'scan', kind: 'scan', tick: 23, span: [23, 29], blur: false, depth: 3 },
];

test('已发倒车命令不等于在看反面顺序：只采信 actualDirection 回读', () => {
  const tl = new Timeline(events);
  assert.equal(tl.actualDirectionAt(15), 1);  // 命令已发，回读仍是正向
  assert.equal(tl.actualDirectionAt(17), 1);
  assert.equal(tl.actualDirectionAt(21), -1); // 接触器回读后才反向
  assert.equal(tl.actualDirectionAt(23), -1);
});

test('张力是独立传感器：停机不推断松张力，晚到记录按 tick 生效', () => {
  const tl = new Timeline(events);
  const q1 = tl.tensionQualified(17, [23, 38]);
  assert.equal(q1.ok, true);
  assert.equal(q1.tension, 25); // tick16 晚到但排序后生效
  const none = new Timeline([{ device: 'motion', kind: 'actualDirection', tick: 0, value: 0 }]);
  assert.equal(none.tensionQualified(5, [23, 38]).ok, false);
  assert.equal(tl.tensionQualified(30, [30, 38]).ok, false); // 25 低于区间
});

test('覆盖层伤痕须无遮挡且完整落在空载区间；blur 不得作阴性证据', () => {
  const tl = new Timeline(events);
  // tick17：无空载区间且 blur
  assert.equal(tl.coverExposureAt(17, [28, 33], true).ok, false);
  // tick23：无 blur，span 完整落在 [20,33)
  assert.equal(tl.coverExposureAt(23, [23, 29], false).ok, true);
  // 部分超出空载区间 => 不可证
  assert.equal(tl.coverExposureAt(23, [18, 24], false).ok, false);
  // 空载声明在扫描之后 => 不生效
  assert.equal(tl.coverExposureAt(21, [22, 25], false).ok, false);
});

test('乱序事件按 tick 重排后再暴露状态', () => {
  const tl = new Timeline([...events].reverse());
  assert.equal(tl.actualDirectionAt(23), -1);
  assert.equal(tl.tensionAt(17), 25);
});

test('无实际方向回读时扫描帧不可转换，证据不予采信', async () => {
  const { runInspection } = await import('../lib/engine.mjs');
  const { readFile } = await import('node:fs/promises');
  const records = JSON.parse(await readFile('fixtures/records.json', 'utf8'));
  const nodir = JSON.parse(JSON.stringify(records));
  nodir.events = nodir.events.filter(e => e.kind !== 'actualDirection');
  const r = runInspection(nodir, []);
  assert.equal(r.evidence.length, 0);
  assert.equal(r.rejected.length, 2);
  assert.match(r.rejected[0].reason, /actualDirection/);
});
