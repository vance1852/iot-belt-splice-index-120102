# 循环皮带的接头定位与分段复检

露天装车站换带后的本地复检工具。接收虚拟编码器有符号里程、接头标记、扫描头观测与实际倒车反馈，
把磨损量落到物理带段，区分**已确证的标记跨越（confirmed）**与**仅凭速度推得的相位范围（phase）**，
在停机窗与可空载长度预算内给出当前可执行的取证动作。

## 现场纪律（引擎强制）

- 长度单位分米，区间左闭右开，可跨零点；`lift`/`depth` 单位毫米。
- `change.cut` 按换带前坐标，`newLength` 为新插段长度。切除段不映射到新带；保留段旧缺陷不消失。
- 标记头实扫对上物理标记才是 confirmed；编码器相位一律按 `slipRange` 保留 ±滑差范围。
- 同一环内重码（两只 `D`）允许重复标记：候选不唯一时不强行落点，保留范围，避免另一处接头被误放行。
- 扫描头在标记头下游 `headOffset`，帧转换偏移随 `actualDirection` 换符号；`setDirection` 只是请求，不采信。
- 接头起翘须在独立张力传感器读数落入 `inspectTension` 时取证；停机不自动解除张力。
- 覆盖层伤痕须无遮挡（`blur=false`）且扫描段完整落在生效空载区间；`blur` 不得作阴性证据。
- 歧义读数（相位范围跨多物料/多接头）不对任一对象判超限，只登记保留范围。
- 规划器不为补编号重扫已证带段；超预算对象列入“本窗扫不到”。
- `nextChanges` 支持连续办理换带：后续 cut 按当前环坐标，已切除缺陷不复活，新段不挂旧缺陷。

## 模块

- `lib/topology.mjs`：换带拓扑、新旧里程互译、物料段与接头特征（支持跨零点切除）。
- `lib/timeline.mjs`：事件按 tick 重排；实际方向、独立张力、空载区间的时刻查询与取证资格。
- `lib/localize.mjs`：标记对齐求解、虚相位校准、扫描头帧转换、滑差范围扩张。
- `lib/evidence.mjs`：扫描取证资格、物理落点、接头/带段台账与限制投用判定。
- `lib/defects.mjs`：历史缺陷接续与损伤增长判定（落点唯一才下结论）。
- `lib/planner.mjs`：停机窗/空载预算内的反向找标与正向等待动作、不可达带段、保留范围。
- `lib/rechange.mjs`：连续换带的拓扑与缺陷接续。
- `lib/wire.mjs`：TCP 分片重组（分片边界无含义），按 channel/session/tick 去重。
- `lib/engine.mjs`：总装；`inspect.mjs` 为命令行入口。

## 用法

```bash
node --test                      # 25 项规则测试
node input.mjs                   # 输入摘要（原有读取入口，含 SHA-256 核对）
node inspect.mjs                 # 全量复检报告
node inspect.mjs <资料目录>       # 同结构资料目录
node inspect.mjs fixtures --request join-R --request old:8
node inspect.mjs fixtures --wire fixtures/wire.json   # 从 TCP 报文重组事件
```

`--request` 受理接头 id、带段 id 或 `old:<换带前里程>`；不给定时默认复检全部接头、带段与历史损伤点。
报告含：换带拓扑、标记对齐、取证台账（含不予采信原因）、历史损伤增长、当前可执行动作与本窗扫不到的带段、
保留范围、交接结论（每处损伤是否增长、哪段仍限制投用）。

## 资料

fixtures/program.txt 保存现场规程或设备约定。fixtures/records.json 保存与之对应的合成设备记录。

### 交换约定

长度单位分米。change 的 cut 按换带前坐标，newLength 为新插段长度，区间左闭右开，可跨零点。
signedTravel 以本轮第一帧为原点。marker 是实扫，setDirection 为请求，actualDirection 为接触器读回。
blur 有遮挡，不能作覆盖层阴性证据。lift 和 depth 单位毫米，limits 另给两个部位的复检限值。

### 读取资料

fixtures/wire.json 含两次 TCP 连接的分片，十六进制内容拼接后为 UTF-8 的换行分隔 JSON。
测试只用回环地址重新传送字节。channel 标明记录种类，session 是来源局部键，record 为原记录。
分片边界没有消息含义。

使用 Node.js 24.22.2 和标准库。manifest.json 保存现场规程和记录原件的 SHA-256。
