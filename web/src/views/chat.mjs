import {
  listMessages,
  sendMessage,
  abortSession,
  respondPermission,
  describeError,
  RemoteError,
  getBackend,
  getHermesProfile,
  getSession,
  getClaudeNode,
  listPermissions,
  quotaText,
  quotaTitle,
  fetchHermesModels,
  setHermesModel
} from '../api.mjs?v=20261224d';
import { store } from '../state.mjs?v=20261224d';
import { createBubble, createApprovalCard, relativeTime } from '../ui/bubble.mjs?v=20261224d';
import { showError, showToast } from '../ui/toast.mjs?v=20261224d';

const NEAR_BOTTOM = 80;

export function mount(root, sessionId) {
  const session = store.state.sessions.find((item) => item.id === sessionId);
  const isHermes = getBackend() === 'hermes';
  const isClaude = getBackend() === 'claude';
  const roleLabel = isClaude ? 'Claude' : isHermes ? 'Hermes' : 'DevEco';
  let messages = [...(store.state.messages[sessionId] ?? [])];
  let pending = [];
  let cursor = store.state.messageCursors[sessionId] ?? null;
  let loadingOlder = false;
  let sending = false;
  let busy = false;
  let autoFollow = true;
  let lastSignature = '';

  root.innerHTML = `
    <div class="swipe-back" id="chat-backdrop" aria-hidden="true">
      <div class="sb-head">会话</div>
      <div class="sb-list"></div>
    </div>
    <div class="screen">
      <div class="topbar">
        <button type="button" class="icon-btn" id="chat-back" aria-label="返回">‹</button>
        <div style="flex:1;min-width:0">
          <button type="button" class="title-switch" id="chat-switch">
            <span class="topbar-title" id="chat-title"></span>
            <span class="switch-caret">⌄</span>
          </button>
          <div class="topbar-sub" id="chat-sub"></div>
        </div>
        <span class="quota-pill" id="chat-quota" hidden></span>
        <button type="button" class="model-chip" id="chat-model" hidden></button>
        <div class="status-dot" id="chat-dot"></div>
        <button type="button" class="icon-btn" id="chat-abort" aria-label="中断" title="中断">■</button>
      </div>
      <div class="content" id="chat-scroll">
        <div class="load-more"><button type="button" class="btn" id="chat-more">加载更早的消息</button></div>
        <div class="messages" id="chat-messages"></div>
      </div>
      <div class="composer">
        <textarea id="chat-input" rows="1" placeholder="输入指令…" enterkeyhint="send"></textarea>
        <button type="button" class="btn primary" id="chat-send">发送</button>
      </div>
    </div>
  `;

  const scrollNode = root.querySelector('#chat-scroll');
  const screenNode = root.querySelector('.screen');
  screenNode.classList.add('gesture');

  // 右滑露出的会话列表：先渲染一份快照，拖动 screen 时自然露出
  const backList = root.querySelector('#chat-backdrop .sb-list');
  const recent = (store.state.sessions ?? []).slice(0, 12);
  if (recent.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'sb-item';
    empty.textContent = '暂无会话';
    backList.appendChild(empty);
  } else {
    for (const item of recent) {
      const row = document.createElement('div');
      row.className = 'sb-item';
      row.textContent = item.title || '未命名会话';
      backList.appendChild(row);
    }
  }

  // 右滑返回：跟手拖动，松手超过阈值才返回列表
  let swipeStartX = 0;
  let swipeStartY = 0;
  let swipeDx = 0;
  let swipeMode = null;
  let swiping = false;

  const finishSwipe = (commit) => {
    screenNode.classList.remove('pulling');
    screenNode.classList.add('settle');
    const width = window.innerWidth;
    if (commit) {
      screenNode.style.transform = `translateX(${width}px)`;
      setTimeout(() => {
        if (screenNode.isConnected) location.hash = '#/sessions';
      }, 190);
    } else {
      screenNode.style.transform = '';
    }
    swiping = false;
    swipeMode = null;
    swipeDx = 0;
  };

  screenNode.addEventListener('touchstart', (event) => {
    if (event.touches.length !== 1) return;
    const touch = event.touches[0];
    swipeStartX = touch.clientX;
    swipeStartY = touch.clientY;
    swipeDx = 0;
    swipeMode = null;
  }, { passive: true });

  screenNode.addEventListener('touchmove', (event) => {
    if (event.touches.length !== 1) return;
    const touch = event.touches[0];
    const dx = touch.clientX - swipeStartX;
    const dy = touch.clientY - swipeStartY;
    if (!swipeMode) {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      swipeMode = dx > 0 && Math.abs(dx) > Math.abs(dy) * 1.2 ? 'h' : 'v';
    }
    if (swipeMode !== 'h') return;
    if (dx <= 0) {
      screenNode.style.transform = '';
      swipeDx = 0;
      return;
    }
    swiping = true;
    swipeDx = dx;
    screenNode.classList.remove('settle');
    screenNode.classList.add('pulling');
    screenNode.style.transform = `translateX(${dx}px)`;
    if (event.cancelable) event.preventDefault();
  }, { passive: false });

  screenNode.addEventListener('touchend', () => {
    if (!swiping) {
      swipeMode = null;
      return;
    }
    finishSwipe(swipeDx > Math.min(110, window.innerWidth * 0.26));
  });

  screenNode.addEventListener('touchcancel', () => {
    if (!swiping) return;
    finishSwipe(false);
  });
  const messagesNode = root.querySelector('#chat-messages');
  const inputNode = root.querySelector('#chat-input');
  // 键盘弹出后视口变矮，输入框获得焦点时贴回最新消息
  inputNode.addEventListener('focus', () => {
    setTimeout(() => {
      if (autoFollow) scrollToBottom();
    }, 260);
  });
  const sendBtn = root.querySelector('#chat-send');
  // 不可发送的情况提前置灰并写清原因，而不是等点了才报错
  function updateSendAvailability(nodes) {
    if (sending || isHermes) return;
    const info = (nodes ?? store.state.claudeNodes ?? []).find((item) => item.id === getClaudeNode());
    let placeholder = '输入指令…';
    if (isClaude && getClaudeNode() !== 'local' && info?.readonly === true) {
      sendBtn.disabled = true;
      placeholder = `远程节点只读：${info.detail || '节点不可用'}`;
    } else if (isClaude && getClaudeNode() === 'local' && info && info.available === false) {
      sendBtn.disabled = true;
      placeholder = '本机未找到 claude 命令，暂不支持发送（用 --claude-cli 或在本机配置填 claudeCli）';
    } else if (session?.subagent) {
      sendBtn.disabled = true;
      placeholder = '子代理会话只读，可在主会话继续';
    } else {
      sendBtn.disabled = false;
    }
    inputNode.placeholder = placeholder;
  }
  updateSendAvailability();
  const abortBtn = root.querySelector('#chat-abort');
  const titleNode = root.querySelector('#chat-title');
  const subNode = root.querySelector('#chat-sub');
  const dotNode = root.querySelector('#chat-dot');
  const moreBtn = root.querySelector('#chat-more');

  titleNode.textContent = session?.title || '会话';
  subNode.textContent = `${session?.subagent ? '子代理 · ' : ''}${session?.directory || (isHermes ? 'Hermes' : isClaude ? 'Claude Code' : '')}`;

  if (isHermes) {
    abortBtn.hidden = true;
    inputNode.placeholder = '给 Hermes 发指令（整轮执行完才回显）…';
    setupModelChip();
  }

  function setupModelChip() {
    const chip = root.querySelector('#chat-model');
    chip.hidden = false;
    let current = { provider: '', model: '' };

    function paint() {
      const label = current.model || '选择模型';
      chip.textContent = label.length > 14 ? `${label.slice(0, 13)}…` : label;
      chip.title = `${current.provider} / ${current.model}`;
    }

    fetchHermesModels(getHermesProfile())
      .then((data) => {
        current = data?.current ?? current;
        paint();
      })
      .catch(() => paint());

    chip.addEventListener('click', async () => {
      chip.disabled = true;
      try {
        const data = await fetchHermesModels(getHermesProfile());
        current = data?.current ?? current;
        paint();
        openModelSheet(data?.providers ?? [], current);
      } catch (error) {
        showError(error instanceof RemoteError ? describeError(error.code) : '读取模型列表失败');
      } finally {
        chip.disabled = false;
      }
    });
  }

  function openModelSheet(providers, current) {
    const mask = document.createElement('div');
    mask.className = 'sheet-mask';
    const sheet = document.createElement('div');
    sheet.className = 'sheet';

    const header = document.createElement('div');
    header.className = 'sheet-header';
    const heading = document.createElement('div');
    heading.className = 'sheet-title';
    heading.textContent = '默认模型（影响新建会话）';
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'icon-btn';
    close.textContent = '✕';
    header.append(heading, close);

    const list = document.createElement('div');
    list.className = 'sheet-list';

    const dismiss = () => mask.remove();
    close.addEventListener('click', dismiss);
    mask.addEventListener('click', (event) => {
      if (event.target === mask) dismiss();
    });

    if (providers.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'sheet-empty';
      empty.textContent = '无法获取模型列表（需要 --hermes-ws 连接）';
      list.appendChild(empty);
    }

    for (const provider of providers) {
      const group = document.createElement('div');
      group.className = 'sheet-group';
      const label = document.createElement('div');
      label.className = 'sheet-group-title';
      label.textContent = provider.name || provider.slug;
      group.appendChild(label);

      for (const model of provider.models) {
        const active = provider.slug === current.provider && model === current.model;
        const row = document.createElement('button');
        row.type = 'button';
        row.className = active ? 'sheet-row current' : 'sheet-row';
        const title = document.createElement('span');
        title.className = 'sheet-row-title';
        title.textContent = model;
        const meta = document.createElement('span');
        meta.className = 'sheet-row-meta';
        meta.textContent = active ? '当前' : '';
        row.append(title, meta);
        row.addEventListener('click', async () => {
          row.disabled = true;
          try {
            await setHermesModel(provider.slug, model);
            current = { provider: provider.slug, model };
            dismiss();
            showToast(`已切换为 ${model}（新建会话生效）`);
            const chip = root.querySelector('#chat-model');
            if (chip) {
              chip.textContent = model.length > 14 ? `${model.slice(0, 13)}…` : model;
              chip.title = `${provider.slug} / ${model}`;
            }
          } catch (error) {
            showError(error instanceof RemoteError ? describeError(error.code) : '切换失败');
            row.disabled = false;
          }
        });
        group.appendChild(row);
      }
      list.appendChild(group);
    }

    sheet.append(header, list);
    mask.appendChild(sheet);
    document.body.appendChild(mask);
  }

  const nodeMap = new Map();
  const openFolds = new Set();

  messagesNode.addEventListener(
    'toggle',
    (event) => {
      const target = event.target;
      if (!(target instanceof HTMLDetailsElement)) return;
      if (!target.classList.contains('fold')) return;
      const key = target.dataset.foldKey ?? '';
      if (!key) return;
      if (target.open) openFolds.add(key);
      else openFolds.delete(key);
    },
    true
  );


  root.querySelector('#chat-back').addEventListener('click', () => {
    location.hash = '#/sessions';
  });

  root.querySelector('#chat-switch').addEventListener('click', () => {
    openSessionSheet();
  });

  function openSessionSheet() {
    const mask = document.createElement('div');
    mask.className = 'sheet-mask';

    const sheet = document.createElement('div');
    sheet.className = 'sheet';

    const header = document.createElement('div');
    header.className = 'sheet-header';

    const heading = document.createElement('div');
    heading.className = 'sheet-title';
    heading.textContent = '切换会话';

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'icon-btn';
    close.textContent = '✕';
    close.setAttribute('aria-label', '关闭');

    header.append(heading, close);

    const searchWrap = document.createElement('div');
    searchWrap.className = 'sheet-search';
    const search = document.createElement('input');
    search.type = 'search';
    search.placeholder = '搜索会话标题或目录';
    searchWrap.appendChild(search);

    const list = document.createElement('div');
    list.className = 'sheet-list';

    const dismiss = () => {
      mask.remove();
      document.removeEventListener('keydown', onKey);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') dismiss();
    };

    function renderList(keyword) {
      const query = keyword.trim().toLowerCase();
      const items = store.state.sessions.filter((item) => {
        if (!query) return true;
        return (
          (item.title ?? '').toLowerCase().includes(query) ||
          (item.directory ?? '').toLowerCase().includes(query)
        );
      });

      if (items.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'sheet-empty';
        empty.textContent = '没有匹配的会话';
        list.replaceChildren(empty);
        return;
      }

      const fragment = document.createDocumentFragment();
      for (const item of items) {
        const row = document.createElement('button');
        row.type = 'button';
        row.className = item.id === sessionId ? 'sheet-row current' : 'sheet-row';

        const title = document.createElement('span');
        title.className = 'sheet-row-title';
        title.textContent = item.title || '未命名会话';

        const meta = document.createElement('span');
        meta.className = 'sheet-row-meta';
        const bits = [];
        if (item.id === sessionId) bits.push('当前');
        else if (item.status === 'running') bits.push('进行中');
        else bits.push(relativeTime(item.updated));
        meta.textContent = bits.filter(Boolean).join(' · ');

        row.append(title, meta);
        row.addEventListener('click', () => {
          dismiss();
          if (item.id === sessionId) return;
          store.set({ currentSessionId: item.id });
          location.hash = `#/chat/${item.id}`;
        });
        fragment.appendChild(row);
      }
      list.replaceChildren(fragment);
    }

    search.addEventListener('input', () => renderList(search.value));
    close.addEventListener('click', dismiss);
    mask.addEventListener('click', (event) => {
      if (event.target === mask) dismiss();
    });

    renderList('');

    sheet.append(header, searchWrap, list);
    mask.appendChild(sheet);
    document.body.appendChild(mask);
    document.addEventListener('keydown', onKey);
    setTimeout(() => search.focus(), 60);
  }

  function isNearBottom() {
    return scrollNode.scrollHeight - scrollNode.scrollTop - scrollNode.clientHeight < NEAR_BOTTOM;
  }

  scrollNode.addEventListener('scroll', () => {
    const near = isNearBottom();
    if (near !== autoFollow) {
      autoFollow = near;
      store.set({ settings: { ...store.state.settings, autoFollow: near } });
    }
  });

  function scrollToBottom(behavior = 'auto') {
    scrollNode.scrollTo({ top: scrollNode.scrollHeight, behavior });
  }

  function signature(list) {
    return list
      .map((item) => {
        const segs = Array.isArray(item.segments) ? item.segments : [];
        const segLen = segs.reduce((sum, seg) => sum + String(seg.text ?? '').length, 0);
        const statusKey = segs.map((seg) => seg.status ?? '').join(',');
        return `${item.id}:${item.text?.length ?? 0}:${segs.length}:${segLen}:${item.streaming ? 1 : 0}:${item.status ?? ''}:${statusKey}`;
      })
      .join('|');
  }

  function contentStamp(message) {
    const segs = Array.isArray(message.segments) ? message.segments : [];
    const segLen = segs.reduce((sum, seg) => sum + String(seg.text ?? '').length, 0);
    const statusKey = segs.map((seg) => seg.status ?? '').join(',');
    return `${message.text?.length ?? 0}:${segs.length}:${segLen}:${statusKey}`;
  }

  function renderMessages(force = false) {
    const all = [...pending, ...messages];
    const sig = signature(all);
    if (!force && sig === lastSignature) return;
    lastSignature = sig;

    const ordered = all;
    // 只有最新一条助手消息显示进度条
    const lastAssistantId = [...ordered].reverse().find((item) => item.role !== 'user')?.id ?? '';
    const keepIds = new Set();

    for (const message of ordered) {
      keepIds.add(message.id);
      const existing = nodeMap.get(message.id);
      if (existing) {
        const body = existing.querySelector('.bubble-body');
        if (body && existing.dataset.stamp !== contentStamp(message)) {
          for (const fold of existing.querySelectorAll('details.fold')) {
            const key = fold.dataset.foldKey ?? '';
            if (!key) continue;
            if (fold.open) openFolds.add(key);
            else openFolds.delete(key);
          }
          existing.dataset.stamp = contentStamp(message);
          body.innerHTML = '';
          body.insertAdjacentHTML('beforeend', renderBody(message, { showProgress: message.id === lastAssistantId }));
        }
        if (message.id !== lastAssistantId) {
          existing.querySelectorAll('.progress-bar').forEach((node) => node.remove());
        } else if (message.streaming && !existing.querySelector('.progress-bar')) {
          const bar = document.createElement('div');
          bar.className = 'progress-bar';
          existing.querySelector('.bubble-body')?.appendChild(bar);
        }
      } else {
        const node = createBubble(message, {
          pending: message.status === 'pending',
          failed: message.status === 'failed',
          streaming: message.streaming,
          showProgress: message.id === lastAssistantId,
          roleLabel,
          openSet: openFolds,
          segmentKey: message.id
        });
        node.dataset.stamp = contentStamp(message);
        nodeMap.set(message.id, node);
        messagesNode.appendChild(node);
      }
    }

    for (const [id, node] of nodeMap) {
      if (!keepIds.has(id)) {
        node.remove();
        nodeMap.delete(id);
      }
    }

    renderApprovals();

    if (autoFollow) scrollToBottom();
  }

  function renderBody(message, extra = {}) {
    const node = createBubble(message, {
      pending: message.status === 'pending',
      failed: message.status === 'failed',
      streaming: message.streaming,
      roleLabel,
      openSet: openFolds,
      segmentKey: message.id,
      ...extra
    });
    return node.querySelector('.bubble-body').innerHTML;
  }

  function renderApprovals() {
    const existing = messagesNode.querySelectorAll('.approval');
    for (const node of existing) node.remove();
    const approvals = store.state.approvals.filter((item) => item.sessionId === sessionId);
    for (const approval of approvals) {
      messagesNode.appendChild(
        createApprovalCard(approval, {
          onApprove: (item, card) => decide(item, 'approve', card),
          onDeny: (item, card) => decide(item, 'deny', card),
          onAlways: (item, card) => decide(item, 'always', card)
        })
      );
    }
  }

  async function decide(approval, decision, card) {
    card.querySelectorAll('button').forEach((btn) => {
      btn.disabled = true;
    });
    try {
      await respondPermission(approval.sessionId, approval.id, decision);
      store.set({
        approvals: store.state.approvals.filter((item) => item.id !== approval.id),
        resolvedApprovals: [...(store.state.resolvedApprovals ?? []), approval.id]
      });
      renderMessages(true);
    } catch (error) {
      showError(error instanceof RemoteError ? describeError(error.code) : '操作失败');
      card.querySelectorAll('button').forEach((btn) => {
        btn.disabled = false;
      });
    }
  }

  async function loadInitial() {
    try {
      const result = await listMessages(sessionId);
      messages = mergeMessages(messages, result.items);
      cursor = result.cursor;
      store.set({
        messages: { ...store.state.messages, [sessionId]: messages },
        messageCursors: { ...store.state.messageCursors, [sessionId]: cursor }
      });
      renderMessages(true);
      requestAnimationFrame(() => scrollToBottom());
      await refreshApprovals();
    } catch (error) {
      if (error instanceof RemoteError && error.status === 404) {
        showError('会话不存在或已被删除');
        location.hash = '#/sessions';
        return;
      }
      showError(error instanceof RemoteError ? describeError(error.code) : '加载消息失败');
    }
  }

  async function loadOlder() {
    if (loadingOlder || !cursor) return;
    loadingOlder = true;
    moreBtn.disabled = true;
    const before = scrollNode.scrollHeight;
    try {
      const result = await listMessages(sessionId, cursor);
      messages = mergeMessages(result.items, messages);
      cursor = result.cursor;
      renderMessages(true);
      scrollNode.scrollTop += scrollNode.scrollHeight - before;
    } catch (error) {
      showError(error instanceof RemoteError ? describeError(error.code) : '加载失败');
    } finally {
      loadingOlder = false;
      moreBtn.disabled = false;
      moreBtn.textContent = cursor ? '加载更早的消息' : '没有更早的消息了';
    }
  }

  moreBtn.addEventListener('click', loadOlder);

  function mergeMessages(left, right) {
    const map = new Map();
    for (const item of left) map.set(item.id, item);
    for (const item of right) {
      const existing = map.get(item.id);
      if (existing && (existing.text?.length ?? 0) > (item.text?.length ?? 0)) continue;
      map.set(item.id, item);
    }
    return [...map.values()].sort((a, b) => (a.created ?? 0) - (b.created ?? 0));
  }

  function autoResize() {
    inputNode.style.height = 'auto';
    inputNode.style.height = `${Math.min(140, inputNode.scrollHeight)}px`;
  }

  inputNode.addEventListener('input', autoResize);
  inputNode.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      doSend();
    }
  });
  sendBtn.addEventListener('click', doSend);

  async function doSend() {
    const text = inputNode.value.trim();
    if (!text || sending) return;
    if (store.state.connection !== 'connected') {
      showError('当前未连接，无法发送');
      return;
    }

    sending = true;
    sendBtn.disabled = true;
    const localId = `local_${Date.now()}`;
    const optimistic = {
      id: localId,
      role: 'user',
      type: 'text',
      text,
      created: Date.now(),
      status: 'pending'
    };
    pending = [...pending, optimistic];
    inputNode.value = '';
    autoResize();
    autoFollow = true;
    renderMessages(true);
    scrollToBottom('smooth');

    try {
      await sendMessage(sessionId, text);
      pending = pending.filter((item) => item.id !== localId);
      busy = true;
      updateAbort();
      renderMessages(true);
      if (isHermes) {
        subNode.textContent = 'Hermes 正在执行…';
        appendTypingHint(true);
      } else {
        setTimeout(loadTail, 800);
      }
    } catch (error) {
      appendTypingHint(false);
      const node = nodeMap.get(localId);
      if (node) node.classList.add('failed');
      showError(error instanceof RemoteError ? describeError(error.code) : '发送失败');
      pending = pending.map((item) => (item.id === localId ? { ...item, status: 'failed' } : item));
      renderMessages(true);
    } finally {
      sending = false;
      sendBtn.disabled = false;
    }
  }

  async function loadTail() {
    try {
      const result = await listMessages(sessionId);
      messages = mergeMessages(messages, result.items);
      store.set({ messages: { ...store.state.messages, [sessionId]: messages } });
      renderMessages(true);
      if (isHermes) {
        appendTypingHint(false);
        subNode.textContent = session?.directory || 'Hermes';
        busy = false;
        updateAbort();
      }
    } catch {
      // ignore
    }
  }

  let typingNode = null;
  function appendTypingHint(on) {
    if (!isHermes) return;
    if (on) {
      if (typingNode) return;
      typingNode = document.createElement('div');
      typingNode.className = 'bubble assistant pending';
      typingNode.textContent = '正在执行…';
      messagesNode.appendChild(typingNode);
      if (autoFollow) scrollToBottom();
      return;
    }
    typingNode?.remove();
    typingNode = null;
  }

  abortBtn.addEventListener('click', async () => {
    abortBtn.disabled = true;
    abortBtn.textContent = '…';
    try {
      await abortSession(sessionId);
      busy = false;
      updateAbort();
      subNode.textContent = '已中断';
    } catch (error) {
      showError(error instanceof RemoteError ? describeError(error.code) : '中断失败');
    } finally {
      abortBtn.disabled = false;
      abortBtn.textContent = '■';
    }
  });

  function updateAbort() {
    abortBtn.style.opacity = busy ? '1' : '0.4';
  }
  updateAbort();

  let lastIdleTick = store.state.idleTicks?.[sessionId] ?? 0;
  let lastVisibleAt = store.state.visibleAt ?? 0;
  let lastConnection = store.state.connection;
  let approvalsTried = false;

  // 打开会话、回到前台、重连成功后都对齐一次待处理审批
  async function refreshApprovals() {
    if (isHermes) return true;
    try {
      const pending = await listPermissions();
      const mine = pending.filter((item) => item.sessionId === sessionId);
      if (mine.length === 0) return true;
      const merged = [...store.state.approvals];
      for (const item of mine) {
        if ((store.state.resolvedApprovals ?? []).includes(item.id)) continue;
        if (!merged.some((existing) => existing.id === item.id)) merged.push(item);
      }
      if (merged.length !== store.state.approvals.length) {
        store.set({ approvals: merged });
        renderMessages(true);
      }
      return true;
    } catch {
      // 拉取待处理审批失败不影响消息展示，等连接就绪后再试
      return false;
    }
  }

  function applyState(state) {
    dotNode.className = `status-dot ${state.connection}`;
    const quotaNode = root.querySelector('#chat-quota');
    if (quotaNode) {
      const qText = quotaText(state.quota);
      quotaNode.hidden = !qText;
      if (qText) {
        quotaNode.textContent = qText;
        quotaNode.title = quotaTitle(state.quota);
        const pct = Number((/^(\d+)%/.exec(qText) ?? [])[1]);
        quotaNode.classList.toggle('low', Number.isFinite(pct) && pct < 10);
      }
    }
    const visibleAt = state.visibleAt ?? 0;
    if (visibleAt && visibleAt !== lastVisibleAt) {
      lastVisibleAt = visibleAt;
      loadTail();
      refreshApprovals();
    }
    if (state.connection === 'connected' && !approvalsTried) {
      approvalsTried = true;
      refreshApprovals().then((ok) => {
        if (!ok) approvalsTried = false;
      });
    }
    lastConnection = state.connection;
    const remote = state.messages[sessionId];
    if (Array.isArray(remote) && remote.length >= messages.length) {
      messages = remote;
    }
    const approvals = state.approvals.filter((item) => item.sessionId === sessionId);
    if (approvals.length > 0 && !busy) {
      busy = true;
      updateAbort();
    }
    if (isHermes && state.hermesStatus?.sessionId === sessionId && state.hermesStatus.text) {
      subNode.textContent = state.hermesStatus.text.slice(0, 90);
    }
    const tick = state.idleTicks?.[sessionId] ?? 0;
    if (tick !== lastIdleTick) {
      lastIdleTick = tick;
      if (isHermes) {
        appendTypingHint(false);
        busy = false;
        updateAbort();
        loadTail();
      }
    }
    renderMessages();
  }

  loadInitial();

  // 兜底：页面可见时每 10s 对齐一次会话，SSE 被系统挂起时也能补到新消息
  let lastPolledUpdated = session?.updated ?? 0;
  const pollTimer = setInterval(async () => {
    if (isHermes || document.visibilityState !== 'visible') return;
    try {
      const info = await getSession(sessionId);
      if (info.updated && info.updated !== lastPolledUpdated) {
        lastPolledUpdated = info.updated;
        await loadTail();
      }
    } catch (error) {
      // 会话已被删除时停止轮询，避免持续 404
      if (error instanceof RemoteError && error.status === 404) clearInterval(pollTimer);
    }
  }, 10000);

  // 键盘弹出/收起导致视口变化时，若在跟随底部就贴回最新消息
  const onViewportResize = () => {
    if (autoFollow) scrollToBottom();
  };
  window.addEventListener('resize', onViewportResize);

  return {
    unmount() {
      clearInterval(pollTimer);
      window.removeEventListener('resize', onViewportResize);
    },
    update(state) {
      applyState(state);
      updateSendAvailability(state.claudeNodes);
    }
  };
}
