import { renderMarkdown, escapeHtml } from './markdown.mjs?v=20261224d';

const ROLE_LABEL = {
  user: '你',
  assistant: 'DevEco',
  system: '系统'
};

export function createBubble(message, options = {}) {
  const role = message.role === 'user' ? 'user' : message.role === 'system' ? 'system' : 'assistant';
  const node = document.createElement('div');
  node.className = `bubble ${role}`;
  node.dataset.messageId = message.id;

  if (options.pending) node.classList.add('pending');
  if (options.failed) node.classList.add('failed');

  const body = document.createElement('div');
  body.className = 'bubble-body';
  body.innerHTML = renderBubbleHtml(message, options);
  node.appendChild(body);

  const meta = document.createElement('div');
  meta.className = 'bubble-meta';
  const parts = [];
  if (options.failed) parts.push('发送失败');
  if (message.subagent) parts.push('子代理');
  if (!options.failed) {
    parts.push(options.roleLabel ?? ROLE_LABEL[role]);
    if (message.created) parts.push(formatTime(message.created));
  }
  meta.textContent = parts.join(' · ');
  node.appendChild(meta);

  if (options.showProgress === true && options.streaming && role === 'assistant') {
    const bar = document.createElement('div');
    bar.className = 'progress-bar';
    body.appendChild(bar);
  }

  return node;
}

function renderBubbleHtml(message, options) {
  if (Array.isArray(message.segments) && message.segments.length > 0) {
    return renderSegments(message.segments, options);
  }
  if (message.type && message.type !== 'text' && !message.text) {
    return `<p>${escapeHtml(humanizeType(message.type))}</p>`;
  }
  if (!message.text) {
    if (options.streaming) {
      return '<p class="thinking-hint">正在思考…</p>';
    }
    return '<p>（无内容）</p>';
  }
  return renderMarkdown(message.text);
}

export function renderSegments(segments, options = {}) {
  const blockKey = options.segmentKey ?? '';
  const openSet = options.openSet ?? new Set();
  const out = [];
  let index = 0;
  let textBuffer = [];

  const flushText = () => {
    if (textBuffer.length === 0) return;
    out.push(renderMarkdown(textBuffer.join('')));
    textBuffer = [];
  };

  for (const segment of segments) {
    const kind = segment.kind ?? 'text';
    if (kind === 'text') {
      textBuffer.push(segment.text ?? '');
      index += 1;
      continue;
    }

    flushText();
    const key = `${blockKey}:${index}`;
    const open = openSet.has(key) || segment.open === true;
    const isLast = index === segments.length - 1;
    const status = String(segment.status ?? '').toLowerCase();
    const running = status === 'running' || status === 'pending' || (options.streaming === true && isLast && kind === 'thinking');
    const failed = status === 'error';
    const badge = failed ? '<span class="fold-state failed">失败</span>' : '';
    const label = kind === 'thinking' ? '思考过程' : `工具 · ${escapeHtml(segment.name ?? 'tool')}`;
    const bodyText = String(segment.text ?? '').trim();
    const previewLines = bodyText
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .slice(0, 3)
      .map((line) => (line.length > 100 ? `${line.slice(0, 100)}…` : line));
    const preview = previewLines.length > 0 ? previewLines.join('\n') : '（无内容）';
    out.push(
      `<details class="fold ${kind}${running ? ' is-running' : ''}" data-fold-key="${escapeHtml(key)}"${open ? ' open' : ''}>` +
        `<summary><span class="fold-label">${label}${badge}</span>` +
        `<span class="fold-preview">${escapeHtml(preview)}</span></summary>` +
        `<div class="fold-body">${bodyText ? escapeHtml(bodyText) : '（无内容）'}</div>` +
        '</details>'
    );
    index += 1;
  }
  flushText();

  if (out.length === 0) return '<p>（无内容）</p>';
  return out.join('');
}

export function segmentsText(segments) {
  if (!Array.isArray(segments)) return '';
  return segments
    .filter((segment) => (segment.kind ?? 'text') === 'text')
    .map((segment) => segment.text ?? '')
    .join('');
}

function humanizeType(type) {
  const map = {
    'model-switched': '模型已切换',
    'tool': '工具调用',
    'reasoning': '思考过程',
    'step-start': '开始执行',
    'step-finish': '执行完成'
  };
  return map[type] ?? type;
}

export function formatTime(timestamp) {
  const date = new Date(Number(timestamp));
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  if (sameDay) return `${hh}:${mm}`;
  return `${date.getMonth() + 1}/${date.getDate()} ${hh}:${mm}`;
}

export function relativeTime(timestamp) {
  const value = Number(timestamp);
  if (!value) return '';
  const diff = Date.now() - value;
  if (diff < 60 * 1000) return '刚刚';
  if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / 3600000)} 小时前`;
  if (diff < 7 * 24 * 60 * 60 * 1000) return `${Math.floor(diff / 86400000)} 天前`;
  return formatTime(value);
}

export function createApprovalCard(approval, handlers) {
  const card = document.createElement('div');
  card.className = 'approval';

  const title = document.createElement('div');
  title.className = 'card-title';
  title.textContent = approval.title || '需要确认的操作';

  const desc = document.createElement('div');
  desc.className = 'hint';
  desc.textContent = approval.description || '该操作需要你的授权后才会执行。';

  const actions = document.createElement('div');
  actions.className = 'approval-actions';

  const deny = document.createElement('button');
  deny.type = 'button';
  deny.className = 'btn danger';
  deny.textContent = '拒绝';
  deny.addEventListener('click', () => handlers.onDeny?.(approval, card));

  const approve = document.createElement('button');
  approve.type = 'button';
  approve.className = 'btn primary';
  approve.textContent = '允许';
  approve.addEventListener('click', () => handlers.onApprove?.(approval, card));

  actions.append(deny);
  if (Array.isArray(approval.always) && approval.always.length > 0) {
    const always = document.createElement('button');
    always.type = 'button';
    always.className = 'btn';
    always.textContent = '始终允许';
    always.title = approval.always.join('、');
    always.addEventListener('click', () => handlers.onAlways?.(approval, card));
    actions.append(always);
  }
  actions.append(approve);
  card.append(title, desc, actions);
  return card;
}
