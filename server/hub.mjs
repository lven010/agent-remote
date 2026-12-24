export function createHub() {
  const clients = new Set();

  function subscribe(res, scope, channel = 'hermes') {
    const client = { res, scope, channel };
    clients.add(client);
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no'
    });
    if (typeof res.flushHeaders === 'function') res.flushHeaders();
    res.write(': connected\n\n');

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n');
    }, 25000);

    const cleanup = () => {
      clearInterval(heartbeat);
      clients.delete(client);
    };
    res.on('close', cleanup);
    res.on('error', cleanup);
    return cleanup;
  }

  function publish(frame, sessionId, channel = 'hermes') {
    const payload = `data: ${JSON.stringify(frame)}\n\n`;
    for (const client of clients) {
      if (client.channel !== channel) continue;
      if (client.scope && sessionId && client.scope !== sessionId) continue;
      if (client.res.writableEnded) continue;
      client.res.write(payload);
    }
  }

  function size(channel) {
    if (!channel) return clients.size;
    let total = 0;
    for (const client of clients) if (client.channel === channel) total += 1;
    return total;
  }

  return { subscribe, publish, size };
}
