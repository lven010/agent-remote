import { store } from '../state.mjs?v=20261224d';

const SLIDES = [
  {
    title: '手机只是遥控器',
    desc: 'agent 仍然跑在你的电脑上。手机只负责看和发，代码、模型密钥和数据都不离开电脑。',
    art: `
      <svg viewBox="0 0 240 150" aria-hidden="true">
        <rect x="16" y="24" width="64" height="106" rx="13" fill="#f4f5f7" stroke="#e4e6ea" />
        <path d="M38 62 l13 12 -13 12" fill="none" stroke="#07c160" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" />
        <path d="M60 92 h16" stroke="#07c160" stroke-width="6" stroke-linecap="round" />
        <rect x="112" y="28" width="112" height="78" rx="9" fill="#18212c" />
        <path d="M128 50 l12 11 -12 11" fill="none" stroke="#3ddc84" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" />
        <path d="M148 74 h18" stroke="#3ddc84" stroke-width="5" stroke-linecap="round" />
        <path d="M148 106 h40 l6 12 h-52z" fill="#18212c" />
        <g fill="none" stroke="#07c160" stroke-linecap="round">
          <path d="M88 66 q16 -10 22 2" stroke-width="4" opacity=".55" />
          <path d="M92 84 q12 -7 18 2" stroke-width="4" opacity=".32" />
        </g>
      </svg>`
  },
  {
    title: '三个 agent，一个界面',
    desc: 'DevEco Code、Hermes、Claude Code 用页签切换；本机和远程机器用顶部设备切换。',
    art: `
      <svg viewBox="0 0 240 150" aria-hidden="true">
        <rect x="14" y="26" width="86" height="30" rx="15" fill="#07c160" />
        <text x="57" y="46" text-anchor="middle" fill="#ffffff" font-size="12" font-family="inherit">DevEco Code</text>
        <rect x="108" y="26" width="58" height="30" rx="15" fill="#f2f3f5" stroke="#e4e6ea" />
        <text x="137" y="46" text-anchor="middle" fill="#7a7a7a" font-size="12" font-family="inherit">Hermes</text>
        <rect x="172" y="26" width="54" height="30" rx="15" fill="#f2f3f5" stroke="#e4e6ea" />
        <text x="199" y="46" text-anchor="middle" fill="#7a7a7a" font-size="11" font-family="inherit">Claude</text>
        <rect x="14" y="74" width="120" height="52" rx="10" fill="#ffffff" stroke="#e4e6ea" />
        <rect x="24" y="84" width="8" height="8" rx="4" fill="#07c160" />
        <text x="40" y="93" fill="#191919" font-size="11" font-family="inherit">会话列表</text>
        <rect x="24" y="104" width="96" height="6" rx="3" fill="#eef0f2" />
        <rect x="144" y="74" width="82" height="52" rx="10" fill="#f7f8fa" />
        <circle cx="158" cy="88" r="4" fill="#07c160" />
        <text x="170" y="92" fill="#191919" font-size="11" font-family="inherit">本机</text>
        <text x="158" y="112" fill="#7a7a7a" font-size="11" font-family="inherit">工作室</text>
      </svg>`
  },
  {
    title: '子代理不再是黑盒',
    desc: '子代理会话单独列出，思考过程、每一次工具调用都能看到；它是只读的，要接着做回主会话。',
    art: `
      <svg viewBox="0 0 240 150" aria-hidden="true">
        <rect x="16" y="42" width="72" height="66" rx="14" fill="#18212c" />
        <path d="M38 62 l13 12 -13 12" fill="none" stroke="#3ddc84" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" />
        <path d="M58 86 h18" stroke="#3ddc84" stroke-width="6" stroke-linecap="round" />
        <rect x="98" y="24" width="126" height="40" rx="12" fill="#f4f5f7" stroke="#e4e6ea" />
        <text x="110" y="40" fill="#7a7a7a" font-size="10" font-family="inherit">思考过程</text>
        <rect x="110" y="47" width="96" height="5" rx="2.5" fill="#e4e6ea" />
        <rect x="110" y="56" width="72" height="5" rx="2.5" fill="#eef0f2" />
        <rect x="98" y="72" width="126" height="36" rx="12" fill="#ffffff" stroke="#e4e6ea" />
        <circle cx="112" cy="90" r="5" fill="#07c160" />
        <text x="124" y="94" fill="#191919" font-size="11" font-family="inherit">工具 · Bash</text>
        <rect x="98" y="116" width="58" height="20" rx="10" fill="#eef9f1" />
        <text x="127" y="130" text-anchor="middle" fill="#04994b" font-size="10" font-family="inherit">子代理</text>
      </svg>`
  },
  {
    title: '审批、额度、断线重连',
    desc: '权限请求直接弹在聊天页，顶部常驻剩余额度；网络恢复后会自动补齐消息。',
    art: `
      <svg viewBox="0 0 240 150" aria-hidden="true">
        <rect x="70" y="16" width="100" height="22" rx="11" fill="#eef9f1" />
        <text x="120" y="31" text-anchor="middle" fill="#04994b" font-size="11" font-family="inherit">额度 98%</text>
        <rect x="22" y="50" width="196" height="76" rx="14" fill="#ffffff" stroke="#e4e6ea" />
        <text x="38" y="72" fill="#191919" font-size="12" font-family="inherit">需要确认</text>
        <text x="38" y="90" fill="#7a7a7a" font-size="11" font-family="inherit">执行命令：npm test</text>
        <rect x="38" y="100" width="58" height="18" rx="9" fill="#f2f3f5" />
        <text x="67" y="113" text-anchor="middle" fill="#7a7a7a" font-size="10" font-family="inherit">拒绝</text>
        <rect x="104" y="100" width="58" height="18" rx="9" fill="#07c160" />
        <text x="133" y="113" text-anchor="middle" fill="#ffffff" font-size="10" font-family="inherit">允许</text>
      </svg>`
  }
];

export function mount(root, from = 'sessions') {
  const backTo = from === 'settings' ? '#/settings' : '#/sessions';
  let index = 0;

  root.innerHTML = `
    <div class="onboarding">
      <button type="button" class="onboarding-skip" id="welcome-skip">跳过</button>
      <div class="onboarding-body">
        <div class="onboarding-art" id="welcome-art"></div>
        <div class="onboarding-copy">
          <h2 id="welcome-title"></h2>
          <p id="welcome-desc"></p>
        </div>
      </div>
      <div class="onboarding-dots" id="welcome-dots"></div>
      <button type="button" class="btn primary wide" id="welcome-next">下一步</button>
    </div>
  `;

  const artNode = root.querySelector('#welcome-art');
  const titleNode = root.querySelector('#welcome-title');
  const descNode = root.querySelector('#welcome-desc');
  const dotsNode = root.querySelector('#welcome-dots');
  const nextBtn = root.querySelector('#welcome-next');
  const skipBtn = root.querySelector('#welcome-skip');

  function paint() {
    const slide = SLIDES[index];
    artNode.innerHTML = slide.art;
    titleNode.textContent = slide.title;
    descNode.textContent = slide.desc;
    artNode.classList.remove('swap');
    // 重新触发动画
    void artNode.offsetWidth;
    artNode.classList.add('swap');
    dotsNode.innerHTML = SLIDES.map((_, i) => `<span class="onboarding-dot${i === index ? ' on' : ''}"></span>`).join('');
    nextBtn.textContent = index === SLIDES.length - 1 ? '开始使用' : '下一步';
    skipBtn.hidden = index === SLIDES.length - 1;
  }

  function finish() {
    store.set({ onboardingSeen: true });
    location.hash = backTo;
  }

  nextBtn.addEventListener('click', () => {
    if (index < SLIDES.length - 1) {
      index += 1;
      paint();
      return;
    }
    finish();
  });

  skipBtn.addEventListener('click', finish);

  paint();
  return { unmount() {} };
}
