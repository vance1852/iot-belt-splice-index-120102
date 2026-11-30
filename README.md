# 循环皮带的接头定位与分段复检

fixtures/program.txt 保存现场规程或设备约定。fixtures/records.json 保存与之对应的合成设备记录。

## 交换约定

长度单位分米。change 的 cut 按换带前坐标，newLength 为新插段长度，区间左闭右开，可跨零点。signedTravel 以本轮第一帧为原点。marker 是实扫，setDirection 为请求，actualDirection 为接触器读回。blur 有遮挡，不能作覆盖层阴性证据。lift 和 depth 单位毫米， limits 另给两个部位的复检限值。

## 读取资料

fixtures/wire.json 含两次 TCP 连接的分片，十六进制内容拼接后为 UTF-8 的换行分隔 JSON。测试只用回环地址重新传送字节。channel 标明记录种类，session 是来源局部键，record 为原记录。分片边界没有消息含义。

使用 Node.js 24.22.2 和标准库。运行 node --test 核对输入及回环通信，运行 node input.mjs 查看输入摘要。读取入口也接受同结构资料目录。manifest.json 保存现场规程和记录原件的 SHA-256。
