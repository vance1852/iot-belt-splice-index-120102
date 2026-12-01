import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInspection } from '../lib/engine.mjs';
import { parseWire } from '../lib/wire.mjs';

async function baseRecords() {
  return JSON.parse(await readFile('fixtures/records.json', 'utf8'));
}

const allRequests = ['join-L', 'join-R', 'retained-L', 'new-insert', 'retained-R',
  { oldChainage: 8 }, { oldChainage: 18 }, { oldChainage: 36 }];

test('整机：标记实扫为 confirmed，扫描落点为带滑差的 phase 范围', async () => {
  const r = runInspection(await baseRecords(), allRequests);
  assert.equal(r.alignment.confirmed.length, 3);
  for (const e of r.evidence) assert.equal(e.basis, 'phase'); // 扫描不读码
  assert.deepEqual(r.evidence[0].ranges, [[11, 34]]);
});

test('起翘须在规定张力下取证：张力合格才入台账，停机不自动松张力', async () => {
  const records = await baseRecords();
  const r = runInspection(records, allRequests);
  // tick17 lift=5，张力 25 在 [23,38]，采信但落点歧义
  const lift = r.evidence.find(e => e.metric === 'lift');
  assert.equal(lift.tension, 25);
  assert.equal(lift.over, true);
  assert.deepEqual(lift.spliceIds.sort(), ['join-L', 'join-R']);

  const noTension = JSON.parse(JSON.stringify(records));
  noTension.events = noTension.events.filter(e => !(e.device === 'tension'));
  const r2 = runInspection(noTension, allRequests);
  assert.equal(r2.evidence.some(e => e.metric === 'lift'), false);
  assert.match(r2.rejected[0].reason, /张力/);
});

test('覆盖层伤痕须有无遮挡扫描：blur 与未被空载覆盖都不采信', async () => {
  const records = await baseRecords();
  const r = runInspection(records, allRequests);
  const depth = r.evidence.find(e => e.metric === 'depth');
  assert.equal(depth.value, 3);
  assert.equal(depth.over, false);

  const blurred = JSON.parse(JSON.stringify(records));
  blurred.events.find(e => e.tick === 23).blur = true;
  const r2 = runInspection(blurred, allRequests);
  assert.equal(r2.evidence.some(e => e.metric === 'depth'), false);
  assert.match(r2.rejected.find(x => x.kind === 'depth').reason, /遮挡/);

  const loaded = JSON.parse(JSON.stringify(records));
  loaded.events = loaded.events.filter(e => e.kind !== 'emptyBelt');
  const r3 = runInspection(loaded, allRequests);
  assert.equal(r3.evidence.some(e => e.metric === 'depth'), false);
});

test('歧义超限读数不对任一接头判超限，只保留范围，防止另一接头被误放行', async () => {
  const r = runInspection(await baseRecords(), allRequests);
  for (const id of ['join-L', 'join-R']) {
    const j = r.ledger.joints[id];
    assert.equal(j.ambiguous, true);
    assert.equal(j.restricted, true);
    assert.match(j.note, /范围保留/);
  }
  assert.ok(r.plan.holds.some(h => h.id === 'join-L'));
  assert.ok(r.plan.holds.some(h => h.id === 'join-R'));
});

test('旧段切除后旧缺陷不映射到新带，保留段旧缺陷不消失', async () => {
  const r = runInspection(await baseRecords(), allRequests);
  const removed = r.defects.find(d => d.chainage === 18);
  assert.equal(removed.status, 'removed');
  assert.equal(removed.post, null);
  const kept = r.defects.filter(d => d.status === 'active').map(d => d.chainage);
  assert.deepEqual(kept, [8, 36]);
  // 新插段台账不得挂任何旧缺陷
  assert.ok(!r.handoff.injuries.some(i => i.post >= 13 && i.post < 29 && i.id.startsWith('old@')));
});

test('落点唯一的复检读数才判定增长，歧义时增长留空', async () => {
  const records = await baseRecords();
  // 反向（actualDirection=-1）下 markerFrame = raw + 8。
  // raw [32,38) => markerFrame [40,46)，±9 => [31,55)，仅含旧接头 post40，越过 join-R(29)。
  const unique = JSON.parse(JSON.stringify(records));
  unique.events.push(
    { device: 'tension', kind: 'read', tick: 40, value: 30 },
    { device: 'scan', kind: 'scan', tick: 40, span: [32, 38], blur: false, lift: 3 },
  );
  const r = runInspection(unique, allRequests);
  const ev = r.evidence.find(e => e.tick === 40);
  assert.deepEqual(ev.spliceIds, ['join-old-36']); // 唯一落点，不牵连两只新接头
  const jointDefect = r.defects.find(d => d.chainage === 36);
  assert.equal(jointDefect.growth, 1); // 3 - 2
  assert.match(jointDefect.note, /已确证/);

  const base = runInspection(records, allRequests);
  assert.equal(base.defects.find(d => d.chainage === 36).growth, null);
});

test('规划器在停机窗/空载预算内给动作，超预算列为扫不到，且不重扫已证对象', async () => {
  const r = runInspection(await baseRecords(), allRequests);
  const ids = r.plan.actions.map(a => a.todo.id);
  assert.ok(new Set(ids).size === ids.length); // 去重
  // join-L 反向 27 dm 在窗内
  assert.ok(r.plan.actions.some(a => a.todo.id === 'join-L'));
  // join-R 两向都超 38
  assert.ok(r.plan.unreachable.some(u => u.todo.id === 'join-R'));
  // 已合格对象不进计划：收紧滑差带，构造扩张范围严格落在 retained-L [0,13) 内的合格取证。
  // 正向 markerFrame=raw-8：raw [12,13) => frame [4,5)，滑差 2 => [2,7) 全在 retained-L。
  // 空载区间按扫描头行走坐标系（raw），声明 [11,14) 完整覆盖 raw [12,13)。
  const records = await baseRecords();
  const clean = JSON.parse(JSON.stringify(records));
  clean.loop.slipRange = [-2, 2];
  clean.events = clean.events
    .filter(e => e.tick !== 17 && e.tick !== 23)
    .concat([
      { device: 'motion', kind: 'actualDirection', tick: 31, value: 1 },
      { device: 'deck', kind: 'emptyBelt', tick: 31, span: [11, 14] },
      { device: 'scan', kind: 'scan', tick: 31, span: [12, 13], blur: false, depth: 1 },
    ]);
  const r2 = runInspection(clean, allRequests);
  assert.equal(r2.ledger.segments['retained-L'].restricted, false);
  assert.ok(!r2.plan.actions.some(a => a.todo.id === 'retained-L'));
});

test('TCP 报文重组：分片边界无含义，重复事件按局部键去重', async () => {
  const sessions = JSON.parse(await readFile('fixtures/wire.json', 'utf8'));
  const merged = parseWire(sessions);
  const fixture = JSON.parse(await readFile('fixtures/records.json', 'utf8'));
  assert.deepEqual(merged.map(e => `${e.tick}:${e.kind}`).sort(),
    fixture.events.map(e => `${e.tick}:${e.kind}`).sort());
  const dup = parseWire([sessions[0], sessions[0]]);
  assert.equal(dup.filter(e => e.tick === 0).length, 1);
});
