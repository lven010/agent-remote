// 上游 /api/event 只允许一个活跃订阅者，这里由网关统一订阅一次，
// 再把事件广播给所有手机客户端，避免多设备互抢连接。
export function createDevecoEvents({ proxy, hub, channel = 'deveco' }) {
  let upstream = null;
  let buffer = '';
  let retryTimer = null;
  let stopping = false;

  function forward(block) {
    const lines = block.split('\n');
    const data = lines
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data) return;
    let frame;
    try {
      frame = JSON.parse(data);
    } catch {
      return;
    }
    hub.publish(frame, '', channel);
  }

  async function connect() {
    if (stopping || upstream) return;
    const result = await proxy.openStream('/api/event', {
      onChunk(chunk) {
        buffer += chunk.toString('utf8');
        let index = buffer.indexOf('\n\n');
        while (index !== -1) {
          const block = buffer.slice(0, index);
          buffer = buffer.slice(index + 2);
          forward(block);
          index = buffer.indexOf('\n\n');
        }
      },
      onClose() {
        upstream = null;
        buffer = '';
        scheduleRetry();
      }
    });
    if (!result.ok) {
      scheduleRetry();
      return;
    }
    upstream = result;
  }

  function scheduleRetry() {
    if (stopping || retryTimer) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      connect();
    }, 3000);
  }

  function ensure() {
    if (!upstream) connect();
  }

  function stop() {
    stopping = true;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    if (upstream) upstream.close();
    upstream = null;
  }

  return { ensure, stop, isRunning: () => Boolean(upstream), clients: () => hub.size(channel) };
}
