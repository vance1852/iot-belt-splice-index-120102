// TCP 报文流重组：分片边界没有消息含义，拼接后按换行切分 JSON。
// 去重以 channel/session/tick 为局部键（同一事件可能在重连后重复送达）。
export function parseWire(sessions) {
  const text = sessions
    .flat()
    .map(chunk => Buffer.from(chunk, 'hex').toString('utf8'))
    .join('');
  const seen = new Set();
  const records = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    const key = `${msg.channel}|${msg.session}|${msg.record.tick}|${msg.record.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    records.push(msg.record);
  }
  return records;
}
