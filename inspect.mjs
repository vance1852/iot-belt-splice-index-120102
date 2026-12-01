#!/usr/bin/env node
// 本地复检工具入口。
// 用法：
//   node inspect.mjs [资料目录]                         # 输出全量复检报告
//   node inspect.mjs [资料目录] --request join-L ...    # 受理检修员的物理区段申请
//   node inspect.mjs [资料目录] --wire fixtures/wire.json   # 从 TCP 报文重组事件
import { readFile } from 'node:fs/promises';
import { resolve, basename } from 'node:path';
import { readInput } from './input.mjs';
import { runInspection } from './lib/engine.mjs';
import { parseWire } from './lib/wire.mjs';

function parseArgs(argv) {
  const args = { folder: 'fixtures', requests: [], wire: null };
  const rest = argv.slice(2);
  while (rest.length) {
    const a = rest.shift();
    if (a === '--request') {
      const v = rest.shift();
      if (v && v.includes(':')) {
        const [key, val] = v.split(':');
        if (key === 'old') args.requests.push({ oldChainage: Number(val) });
        else args.requests.push(v);
      } else if (v) args.requests.push(v);
    } else if (a === '--wire') {
      args.wire = rest.shift();
    } else if (!a.startsWith('--')) {
      args.folder = a;
    }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv);
  const input = await readInput(resolve(args.folder));
  const records = input.records;

  if (args.wire) {
    const sessions = JSON.parse(await readFile(resolve(args.wire), 'utf8'));
    records.events = parseWire(sessions);
  }

  const requests = args.requests.length
    ? args.requests
    : [
        ...records.change.splice,
        ...runInspection(records).topology.segments.map(s => s.id),
        ...records.historical.map(h => ({ oldChainage: h.chainage })),
      ];

  const report = runInspection(records, requests);
  printReport(basename(args.folder), report);
}

function line(s = '') { console.log(s); }
function kv(k, v) { console.log(`  ${k}: ${v}`); }

function printReport(name, r) {
  line(`# 皮带复检报告（资料源 ${name}）`);
  line();
  line('## 换带拓扑');
  for (const rc of r.rechanges) {
    line(`  - 后续换带 ${rc.id}：新环长 ${r.topology.newLength} dm，物料段 ${rc.segments} 段`);
  }
  kv('环长 换带前/后', `${r.topology.oldLength} -> ${r.topology.newLength} dm`);
  kv('切除区间（旧坐标）', `[${r.topology.cut[0]}, ${r.topology.cut[1]})`);
  kv('新插段（新坐标）', `[${r.topology.insert[0]}, ${r.topology.insert[1]})`);
  for (const s of r.topology.segments) line(`  - 带段 ${s.id}（${s.material}）新坐标 [${s.post[0]}, ${s.post[1]})`);
  for (const m of r.topology.retainedMarks) line(`  - 保留标记 ${m.code} 旧${m.old} -> 新${m.post}`);
  line();

  line('## 标记对齐（已确证 vs 仅凭速度的相位范围）');
  for (const c of r.alignment.confirmed) line(`  - confirmed tick=${c.tick} 码=${c.code} 新坐标=${c.post}`);
  for (const h of r.alignment.unresolved) line(`  - HOLD tick=${h.tick} 码=${h.code} 候选=${JSON.stringify(h.candidates)}`);
  if (!r.alignment.confirmed.length && !r.alignment.unresolved.length) line('  - 无标记事件');
  line();

  line('## 取证台账');
  for (const e of r.evidence) {
    line(`  - tick=${e.tick} ${e.target}/${e.metric}=${e.value}（限值 ${e.limit}）basis=${e.basis} 方向=${e.direction}`);
    line(`    markerFrame=[${e.markerSpan[0]}, ${e.markerSpan[1]}) 相位范围=${JSON.stringify(e.ranges)}`);
    line(`    涉及接头=[${e.spliceIds.join(', ')}] 涉及带段=[${e.segmentIds.join(', ')}] ${e.over ? '超限' : '未超限'}`);
  }
  for (const x of r.rejected) line(`  - 不予采信 tick=${x.tick} ${x.kind}=${x.value}：${x.reason}`);
  line();

  line('## 历史损伤接续');
  for (const d of r.defects) {
    const growth = d.growth === null ? '未判定（范围保留）' : `${d.growth >= 0 ? '+' : ''}${d.growth} mm`;
    line(`  - 旧里程 ${d.chainage} ${d.surface}：${d.status === 'removed' ? '已切除，不映射新带' : `新坐标 ${d.post}，增长 ${growth}`}`);
    line(`    ${d.note}`);
  }
  line();

  line('## 当前可执行取证动作');
  kv('当前锚点', r.plan.origin);
  kv('实际方向回读', r.plan.direction);
  kv('预算', `停机窗 ${r.plan.budgets.turnWindow} / 空载长度 ${r.plan.budgets.emptyTravel}`);
  for (const a of r.plan.actions) {
    line(`  - ${a.todo.kind} ${a.todo.id}：${a.pick.route}，行走 ${a.pick.cost} dm，途经标记 ${a.pick.via}`);
    line(`    ${a.evidence}`);
  }
  for (const u of r.plan.unreachable) {
    line(`  - 本窗扫不到 ${u.todo.kind} ${u.todo.id}：${u.reason}`);
  }
  line();

  line('## 保留范围（对齐变化可能误放行）');
  for (const h of r.plan.holds) line(`  - ${h.kind} ${h.id}：${h.reason}`);
  if (!r.plan.holds.length) line('  - 无');
  line();

  line('## 交接结论');
  for (const i of r.handoff.injuries) line(`  - 损伤 ${i.id} ${i.surface}：${i.note}`);
  line('  限制投用：');
  for (const j of r.handoff.restrictedJoints) line(`    接头 ${j.id}（${j.note}）`);
  for (const s of r.handoff.restrictedSegments) line(`    带段 ${s.id}（${s.note}）`);
  line(`  可放行：${r.handoff.clearToUse.length ? r.handoff.clearToUse.join(', ') : '无'}`);
}

main().catch(err => {
  console.error('复检失败：' + err.message);
  process.exitCode = 1;
});
