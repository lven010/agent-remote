let layer = null;

function getLayer() {
  if (!layer) layer = document.getElementById('toast-layer');
  return layer;
}

export function showToast(message, options = {}) {
  const text = typeof message === 'string' ? message.trim() : '';
  if (!text) return;
  const host = getLayer();
  if (!host) return;
  const node = document.createElement('div');
  node.className = options.error ? 'toast error' : 'toast';
  node.textContent = text;
  host.appendChild(node);
  setTimeout(() => {
    node.remove();
  }, options.duration ?? 2600);
}

export function showError(message) {
  showToast(message, { error: true, duration: 3600 });
}

export function confirmDialog({ title, description, confirmText = '确认', cancelText = '取消', danger = false }) {
  return new Promise((resolve) => {
    const mask = document.createElement('div');
    mask.className = 'confirm-mask';

    const box = document.createElement('div');
    box.className = 'confirm-box';

    const heading = document.createElement('h3');
    heading.textContent = title;

    const desc = document.createElement('p');
    desc.textContent = description ?? '';

    const actions = document.createElement('div');
    actions.className = 'confirm-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn';
    cancelBtn.textContent = cancelText;

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = danger ? 'btn danger' : 'btn primary';
    confirmBtn.textContent = confirmText;

    const close = (value) => {
      mask.remove();
      resolve(value);
    };

    cancelBtn.addEventListener('click', () => close(false));
    confirmBtn.addEventListener('click', () => close(true));
    mask.addEventListener('click', (event) => {
      if (event.target === mask) close(false);
    });

    actions.append(cancelBtn, confirmBtn);
    box.append(heading, desc, actions);
    mask.appendChild(box);
    document.body.appendChild(mask);
    confirmBtn.focus();
  });
}
