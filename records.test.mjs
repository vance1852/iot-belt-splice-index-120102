import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

test("重码叠加换段和晚到的真实倒向。", async () => {
  const source = new URL('./fixtures/records.json', import.meta.url);
  const records = JSON.parse(await readFile(source, 'utf8'));
  assert.equal(records.loop.marks[0][1],records.loop.marks[1][1]);
  assert.ok(records.change.cut[1] > records.historical[1].chainage);
  assert.ok(records.events[5].tick < records.events[7].tick);
});
