import { fetchInfo, pair, describeError, RemoteError } from '../api.mjs?v=20261224d';
import { store } from '../state.mjs?v=20261224d';
import { showError } from '../ui/toast.mjs?v=20261224d';

export function mount(root) {
  const state = {
    info: null,
    error: '',
    busy: false
  };

  root.innerHTML = `
    <div class="screen">
      <div class="topbar">
        <div class="topbar-title">连接电脑</div>
        <div class="status-dot"></div>
      </div>
      <div class="content">
        <div class="pad">
          <div class="panel" id="pair-host">
            <h3>电脑端就绪检查</h3>
            <div class="kv"><span>主机</span><span id="pair-host-name">检测中…</span></div>
            <div class="kv"><span>服务版本</span><span id="pair-version">-</span></div>
            <div class="kv"><span>上游服务</span><span id="pair-upstream">-</span></div>
          </div>

          <div class="field" id="pair-field">
            <label for="pair-code">6 位配对码（显示在电脑终端里）</label>
            <input id="pair-code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" />
          </div>

          <div class="error-text" id="pair-error"></div>

          <button type="button" class="btn primary wide" id="pair-submit">连接</button>

          <p class="hint" style="margin-top: 18px">
            手机与电脑需连接同一个 WiFi。在电脑上运行
            <code>npm start</code> 后，终端会打印本页地址与配对码。
          </p>
        </div>
      </div>
    </div>
  `;

  const codeInput = root.querySelector('#pair-code');
  const codeField = root.querySelector('#pair-field');
  const submit = root.querySelector('#pair-submit');
  const errorBox = root.querySelector('#pair-error');
  const hostName = root.querySelector('#pair-host-name');
  const versionNode = root.querySelector('#pair-version');
  const upstreamNode = root.querySelector('#pair-upstream');

  function setError(message) {
    state.error = message;
    errorBox.textContent = message ?? '';
    if (message) showError(message);
  }

  async function loadInfo() {
    try {
      const info = await fetchInfo();
      state.info = info;
      hostName.textContent = info.host ?? '未知';
      versionNode.textContent = info.version ?? '-';
      upstreamNode.textContent = info.upstream ?? '-';
      if (info.pairingRequired === false) await autoConnect();
    } catch (error) {
      hostName.textContent = '无法获取';
      setError(error instanceof RemoteError ? error.message : '无法连接网关');
    }
  }

  async function autoConnect() {
    if (state.busy) return;
    state.busy = true;
    codeField.hidden = true;
    submit.disabled = true;
    submit.textContent = '正在连接…';
    try {
      await pair('', navigator.userAgent.slice(0, 100));
      store.set({ connection: 'connected' });
      location.hash = '#/sessions';
    } catch (error) {
      const message = error instanceof RemoteError ? describeError(error.code) : String(error?.message ?? error);
      setError(message);
      codeField.hidden = false;
      submit.disabled = false;
      submit.textContent = '重试连接';
    } finally {
      state.busy = false;
    }
  }

  async function doPair() {
    if (state.busy) return;
    const code = codeInput.value.trim();
    if (!/^\d{6}$/.test(code)) {
      setError('请输入 6 位数字配对码');
      return;
    }
    state.busy = true;
    submit.disabled = true;
    submit.textContent = '连接中…';
    try {
      await pair(code, navigator.userAgent.slice(0, 100));
      store.set({ connection: 'connected' });
      location.hash = '#/sessions';
    } catch (error) {
      const message = error instanceof RemoteError ? describeError(error.code) : String(error?.message ?? error);
      setError(message);
      codeInput.select();
    } finally {
      state.busy = false;
      submit.disabled = false;
      submit.textContent = '连接';
    }
  }

  codeInput.addEventListener('input', () => {
    codeInput.value = codeInput.value.replace(/\D/g, '').slice(0, 6);
    errorBox.textContent = '';
  });
  codeInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') doPair();
  });
  submit.addEventListener('click', () => {
    if (state.info?.pairingRequired === false) autoConnect();
    else doPair();
  });

  loadInfo();
  setTimeout(() => {
    if (state.info?.pairingRequired !== false) codeInput.focus();
  }, 120);

  return {
    update(next) {
      const dot = root.querySelector('.status-dot');
      if (dot) dot.className = `status-dot ${next.token ? 'connected' : ''}`;
    }
  };
}
