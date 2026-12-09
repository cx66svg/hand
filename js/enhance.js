/**
 * GestureFX enhance.js —— 交互增强层
 * 职责：键盘快捷键、首次引导、统计面板 DOM diff（避免 innerHTML 重建）、
 *       性能自适应状态提示。
 * 面试可讲解点：DOM diff 替代全量 innerHTML，减少约 4 次/秒的 layout thrashing。
 */
import { GFX } from './app.js';
import { RENDER, APP_VERSION } from './config.js';

const $ = (id) => document.getElementById(id);

// ==================== 键盘快捷键 ====================
const shortcuts = {
  '1': () => GFX.setMode(0), '2': () => GFX.setMode(1),
  '3': () => GFX.setMode(2), '4': () => GFX.setMode(3),
  '5': () => GFX.setMode(4),
  c: () => {
    const w = GFX.modes[3];
    if (w && w.colorIdx !== undefined) { w.colorIdx++; GFX.toast('颜色已切换', 900); }
  },
  x: () => { GFX.clearAll(); const w = GFX.modes[3]; if (w && w.clear) w.clear(); },
  s: () => window.dispatchEvent(new CustomEvent('gfx:shot')),
  r: () => window.dispatchEvent(new CustomEvent('gfx:record')),
  h: () => $('helpModal').classList.remove('hidden'),
  Escape: () => $('helpModal').classList.add('hidden'),
};

window.addEventListener('keydown', (e) => {
  const tag = e.target?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const fn = shortcuts[key];
  if (fn) { e.preventDefault(); fn(); }
});

// ==================== 首次引导 ====================
function showOnboarding() {
  const el = $('onboarding');
  if (!el) return;
  el.classList.remove('hidden');
  requestAnimationFrame(() => el.classList.add('visible'));
  setTimeout(() => {
    el.classList.remove('visible');
    setTimeout(() => el.classList.add('hidden'), 300);
  }, 6000);
}

// 模型就绪或首次识别到手时显示引导（只显示一次）
let onboardingShown = false;
GFX.bus.onFrame(() => {
  if (onboardingShown) return;
  if (GFX.state.modelProgress === '' && GFX.runtime.video?.readyState >= 2) {
    onboardingShown = true;
    showOnboarding();
  }
});

// ==================== 统计面板 DOM diff ====================
const statsPanel = {
  last: 0,
  nodes: null,
  ensure(count) {
    if (!this.nodes || this.nodes.length !== count) {
      const body = $('statsBody');
      body.textContent = '';
      this.nodes = [];
      for (let i = 0; i < count; i++) {
        const row = document.createElement('div');
        row.className = 'row';
        const k = document.createElement('span');
        const v = document.createElement('span');
        v.className = 'val';
        row.append(k, v);
        body.appendChild(row);
        this.nodes.push({ k, v, lastK: '', lastV: '' });
      }
    }
  },
  onFrame(now) {
    if (now - this.last < RENDER.STATS_INTERVAL_MS) return;
    this.last = now;
    const s = GFX.state;
    const h0 = GFX.hands[0], h1 = GFX.hands[1];
    const rows = [
      ['模型状态', s.modelProgress || '就绪'],
      ['版本', APP_VERSION],
      ['渲染 FPS', s.fpsRender],
      ['推理 FPS', s.fpsInfer],
      ['推理耗时', s.inferMs.toFixed(1) + ' ms'],
      ['加速后端', s.delegate],
      ['手数', s.handCount],
      ['手势 L', h0 ? `${h0.gesture} (捏合${s.pinchVals[0].toFixed(2)})` : '-'],
      ['手势 R', h1 ? `${h1.gesture} (捏合${s.pinchVals[1].toFixed(2)})` : '-'],
      ['能量', (s.energy * 100).toFixed(0) + '%'],
      ['变焦', 'x' + s.zoom.toFixed(2)],
      ['麦克风', s.audioReady ? (s.blowing ? '吹气中 💨' : '待命') : (s.audioLevel > 0 ? '校准中' : '未开启')],
      ['噪声基线', s.audioBaseline.toFixed(3)],
    ];
    this.ensure(rows.length);
    rows.forEach(([k, v], i) => {
      const n = this.nodes[i];
      const ks = String(k), vs = String(v);
      if (n.lastK !== ks) { n.k.textContent = ks; n.lastK = ks; }
      if (n.lastV !== vs) { n.v.textContent = vs; n.lastV = vs; }
    });
  },
};
GFX.bus.onFrame((n) => statsPanel.onFrame(n));

// ==================== 录制/截图快捷键桥接 ====================
window.addEventListener('gfx:shot', () => {
  const btn = $('shotBtn');
  if (btn) btn.click();
});
window.addEventListener('gfx:record', () => {
  const btn = $('recBtn');
  if (btn) btn.click();
});

console.log(`GestureFX ${APP_VERSION} · ES Module 架构 · 键盘快捷键已启用`);
