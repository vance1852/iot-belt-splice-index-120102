// 事件时间线：现场记录可能乱序到达（见 fixtures 中 tick 16 的张力晚到），
// 一律按 tick 重排；同一 tick 内先处理状态量再处理观测。
// 关键纪律：
//  - setDirection 只是请求，方向只采信 actualDirection 接触器回读；
//  - 张力来自独立传感器，停机不代表松张力；
//  - 空载区间由 deck 事件声明，按声明 tick 生效。

export function sortEvents(events) {
  const rank = { travel: 0, actualDirection: 0, read: 0, emptyBelt: 0, marker: 1, scan: 2, setDirection: 3 };
  return [...events].sort((a, b) => a.tick - b.tick || (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9));
}

export class Timeline {
  constructor(events) {
    this.events = sortEvents(events);
  }

  // tick t 时刻（含）最近一次实际方向；未有回读返回 null（命令方向不采信）。
  actualDirectionAt(t) {
    let value = null;
    for (const e of this.events) {
      if (e.tick > t) break;
      if (e.kind === 'actualDirection') value = e.value;
    }
    return value;
  }

  // tick t 时刻（含）最近一次有符号里程；无记录返回 null。
  travelAt(t) {
    let value = null;
    for (const e of this.events) {
      if (e.tick > t) break;
      if (e.kind === 'travel') value = e.signedTravel;
    }
    return value;
  }

  // tick t 时刻（含）最近一次独立张力读数；无读数返回 null（不得按停机推断）。
  tensionAt(t) {
    let value = null;
    for (const e of this.events) {
      if (e.tick > t) break;
      if (e.device === 'tension' && e.kind === 'read') value = e.value;
    }
    return value;
  }

  tensionQualified(t, inspectTension) {
    const v = this.tensionAt(t);
    if (v === null) return { ok: false, reason: '无独立张力读数，停机不等于松张力', tension: null };
    const [lo, hi] = inspectTension;
    const ok = v >= lo && v <= hi;
    return { ok, reason: ok ? null : `张力 ${v} 不在取证区间 [${lo}, ${hi}]`, tension: v };
  }

  // tick t 时刻生效中的空载区间（声明 tick <= t，扫描头行走坐标系）。
  emptySpansAt(t) {
    return this.events
      .filter(e => e.kind === 'emptyBelt' && e.tick <= t)
      .map(e => ({ tick: e.tick, span: e.span }));
  }

  // 覆盖层伤痕取证：扫描区间必须完整落在某个已生效空载区间内且无遮挡。
  coverExposureAt(t, rawSpan, blur) {
    if (blur) return { ok: false, reason: '扫描有遮挡（blur），不能作覆盖层证据' };
    const active = this.emptySpansAt(t);
    if (active.length === 0) return { ok: false, reason: '扫描时刻无生效空载区间，煤层遮挡' };
    const covered = active.some(({ span }) => rawSpan[0] >= span[0] - 1e-9 && rawSpan[1] <= span[1] + 1e-9);
    return covered
      ? { ok: true, reason: null }
      : { ok: false, reason: `扫描段 [${rawSpan[0]}, ${rawSpan[1]}) 未被空载区间完整覆盖` };
  }

  scans() {
    return this.events.filter(e => e.kind === 'scan');
  }

  markers() {
    return this.events.filter(e => e.kind === 'marker');
  }
}
