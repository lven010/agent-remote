import { fetchInfo, fetchHealth, rotatePairingCode, describeError, RemoteError } from '../api.mjs?v=20261224d';
import { store, clearPersisted } from '../state.mjs?v=20261224d';
import { showToast, showError, confirmDialog } from '../ui/toast.mjs?v=20261224d';

export function mount(root) {
  root.innerHTML = `
    <div class="screen">
      <div class="topbar">
        <button type="button" class="icon-btn" id="settings-back" aria-label="返回">‹</button>
        <div class="topbar-title">设置与诊断</div>
      </div>
      <div class="content">
        <div class="pad">
          <div class="panel">
            <h3>连接</h3>
            <div class="kv"><span>主机</span><span id="info-host">-</span></div>
            <div class="kv"><span>地址</span><span id="info-origin">-</span></div>
            <div class="kv"><span>状态</span><span id="info-status">-</span></div>
            <div class="kv"><span>令牌</span><span id="info-token">-</span></div>
          </div>

          <div class="panel">
            <h3>诊断</h3>
            <div class="kv"><span>上游可达</span><span id="info-health">未检测</span></div>
            <div class="kv"><span>忽略事件数</span><span id="info-ignored">0</span></div>
            <button type="button" class="btn wide" id="settings-health" style="margin-top: 12px">测试连接</button>
          </div>

          <div class="panel">
            <h3>配对码</h3>
            <p class="hint" id="pair-show">用于给新设备配对，点击下方按钮生成新的配对码。</p>
            <button type="button" class="btn wide" id="settings-rotate">生成新配对码</button>
          </div>

          <div class="panel">
            <h3>使用引导</h3>
            <p class="hint">手机只做收发，agent 在电脑上运行。第一次用可以看一遍。</p>
            <button type="button" class="btn wide" id="settings-guide">重新查看引导</button>
          </div>

          <div class="panel">
            <h3>危险操作</h3>
            <button type="button" class="btn danger wide" id="settings-disconnect">断开并清除本机登录</button>
          </div>
        </div>
      </div>
    </div>
  `;

  root.querySelector('#settings-back').addEventListener('click', () => {
    location.hash = '#/sessions';
  });

  root.querySelector('#settings-guide').addEventListener('click', () => {
    location.hash = '#/welcome/settings';
  });

  root.querySelector('#settings-health').addEventListener('click', async () => {
    const node = root.querySelector('#info-health');
    node.textContent = '检测中…';
    try {
      const result = await fetchHealth();
      node.textContent = result.ok ? '正常' : `异常 (${result.upstreamStatus})`;
    } catch (error) {
      node.textContent = error instanceof RemoteError ? describeError(error.code) : '检测失败';
    }
  });

  fetchInfo()
    .then((info) => {
      if (info?.pairingRequired === false) {
        root.querySelector('#pair-show').textContent = '配对码已关闭（启动时带 --no-pairing），新设备打开页面即自动连接。';
        root.querySelector('#settings-rotate').hidden = true;
      }
    })
    .catch(() => {});

  root.querySelector('#settings-rotate').addEventListener('click', async () => {
    try {
      const result = await rotatePairingCode();
      root.querySelector('#pair-show').textContent = `新配对码：${result.code}`;
      showToast('已生成新配对码');
    } catch (error) {
      showError(error instanceof RemoteError ? describeError(error.code) : '生成失败');
    }
  });

  root.querySelector('#settings-disconnect').addEventListener('click', async () => {
    const ok = await confirmDialog({
      title: '断开连接',
      description: '将清除本机保存的令牌，下次使用需要重新扫码/输入配对码。',
      confirmText: '断开',
      danger: true
    });
    if (!ok) return;
    clearPersisted();
    store.resetConnection();
    location.hash = '#/pair';
  });

  function render(state) {
    const host = root.querySelector('#info-host');
    if (!host) return;
    host.textContent = state.host?.name ?? '-';
    root.querySelector('#info-origin').textContent = location.origin;
    root.querySelector('#info-status').textContent = state.connection;
    root.querySelector('#info-token').textContent = state.token ? `已保存 (${state.token.length} 位)` : '无';
    root.querySelector('#info-ignored').textContent = String(state.ignoredEvents ?? 0);
  }

  render(store.state);

  return { update: render };
}
