/**
 * GestureFX extras.js —— 创新增强层
 * 1. 双手协同：双手张开调能量 / 双手捏合变焦 / 双手合十清空
 * 2. 手势序列状态机：握拳→张开切换模式、捏合双击截图、V 手势保持切换
 * 3. 无障碍：画面边缘快速挥手翻页（无需握拳也能切换）
 * 4. 性能统计面板：FPS / 推理耗时 / 捏合距离 / 麦克风电平实时可视
 * 5. 录制导出：合成画面录制 webm 视频、一键截图
 */

import { GFX } from './app.js';
import { RENDER } from './config.js';
const $ = (id) => document.getElementById(id);

// ============================================================
// 双手协同（能量 / 变焦 / 合十）
// ============================================================
const twoHand = {
  z0: null,       // 进入双手捏合时的基准距离
  mergeT: 0,      // 合十持续时间
  smoothEnergy: 0.5,
  onFrame(now, dt) {
    const hands = GFX.hands;
    // --- 双手张开：能量强度（腕距映射 0~1） ---
    if (hands.length === 2 && hands[0].gesture === 'open' && hands[1].gesture === 'open') {
      const d = Math.hypot(hands[0].landmarks[0].x - hands[1].landmarks[0].x,
        hands[0].landmarks[0].y - hands[1].landmarks[0].y);
      const target = Math.min(Math.max((d - 0.15) / 0.45, 0), 1);
      this.smoothEnergy += (target - this.smoothEnergy) * Math.min(dt * 6, 1);
      GFX.state.energy = this.smoothEnergy;
      GFX.state.zoom = 1; this.z0 = null;
      this.showEnergy(true);
    } else this.showEnergy(hands.length === 2);
    // --- 双手捏合：画面变焦 ---
    if (hands.length === 2 && hands[0].gesture === 'pinch' && hands[1].gesture === 'pinch') {
      const p0 = hands[0].landmarks, p1 = hands[1].landmarks;
      const d = Math.hypot(p0[8].x - p1[8].x, p0[8].y - p1[8].y);
      if (this.z0 === null || this.z0 <= 0) this.z0 = Math.max(d, 0.05);
      GFX.state.zoom = Math.min(Math.max(d / this.z0, 0.6), 2.2);
      GFX.video.style.transform = `scaleX(-1) scale(${GFX.state.zoom.toFixed(3)})`;
    } else {
      this.z0 = null;
      if (Math.abs(GFX.state.zoom - 1) > 0.01) {
        GFX.state.zoom += (1 - GFX.state.zoom) * Math.min(dt * 8, 1);
        GFX.video.style.transform = `scaleX(-1) scale(${GFX.state.zoom.toFixed(3)})`;
      } else GFX.video.style.transform = 'scaleX(-1)';
    }
    // --- 双手合十：清空重置 ---
    if (hands.length === 2) {
      const d = Math.hypot(hands[0].landmarks[9].x - hands[1].landmarks[9].x,
        hands[0].landmarks[9].y - hands[1].landmarks[9].y);
      if (d < 0.1) {
        this.mergeT += dt;
        if (this.mergeT > 0.6) {
          GFX.clearAll();
          const w = GFX.modes[GFX.state.modeIndex];
          if (w && w.clear) w.clear();
          this.mergeT = -2;   // 冷却，防止反复触发
        }
      } else this.mergeT = Math.max(0, this.mergeT);
    } else this.mergeT = 0;
  },
  showEnergy(show) {
    let bar = document.getElementById('energyBar');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'energyBar';
      bar.innerHTML = '<div class="fill"></div>';
      $('stage').appendChild(bar);
    }
    bar.style.display = show ? 'block' : 'none';
    if (show) bar.querySelector('.fill').style.height = (GFX.state.energy * 100).toFixed(0) + '%';
  },
};

// ============================================================
// 手势序列状态机 + 无障碍挥手翻页
// ============================================================
const sequences = {
  fistT: 0, victoryT: 0, waveCool: 0,
  lastClick: 0, lastPinchShortEnd: 0,
  onGestureEvent(e) {
    // 握拳 → 张开：切换下一个模式（窗口 900ms）
    if (e.type === 'stable') {
      const now = performance.now();
      if (e.gesture === 'fist') this.fistT = now;
      else if (e.gesture === 'open' && now - this.fistT > 0 && now - this.fistT < 900) {
        this.fistT = -9999;
        GFX.nextMode(1);
        GFX.toast('已切换：' + GFX.modes[GFX.state.modeIndex].name, 1300);
      }
    }
    // 捏合双击 → 截图（模式三除外，模式三里双击是换颜色）
    if (e.type === 'pinchEnd' && GFX.state.modeIndex !== 3) {
      const now = performance.now();
      if (this.lastPinchShortEnd && now - this.lastPinchShortEnd < 600) {
        this.lastPinchShortEnd = 0;
        recorder.shot();
      } else this.lastPinchShortEnd = now;
    }
  },
  onFrame(now, dt) {
    this.waveCool = Math.max(0, this.waveCool - dt);
    const hand = GFX.hands[0];
    if (!hand) { this.victoryT = 0; this.lastX = undefined; return; }
    // V 手势保持 1 秒 → 切换模式
    if (hand.gesture === 'victory') {
      this.victoryT += dt;
      if (this.victoryT > 1.0 && this.waveCool <= 0) {
        GFX.nextMode(1);
        GFX.toast('已切换：' + GFX.modes[GFX.state.modeIndex].name, 1300);
        this.victoryT = -2;
      }
    } else this.victoryT = Math.max(0, this.victoryT);
    // 边缘挥手翻页（无障碍）：手在画面左右 1/4 区域快速水平挥动
    const dispX = 1 - hand.center.x;          // 呈现坐标（镜像后）
    if (this.lastX !== undefined && this.waveCool <= 0) {
      const vx = (dispX - this.lastX) / Math.max(dt, 0.001);
      if (Math.abs(vx) > 2.2 && (dispX < 0.28 || dispX > 0.72)) {
        GFX.nextMode(1);
        GFX.toast('👋 已翻页：' + GFX.modes[GFX.state.modeIndex].name, 1300);
        this.waveCool = 1.5;
        this.lastX = undefined;
        return;
      }
    }
    this.lastX = dispX;
  },
};

// ============================================================
// 录制器与截图（合成：视频 + 特效层）
// ============================================================
const recorder = {
  canvas: document.createElement('canvas'),
  recording: false, media: null, chunks: [],
  init() {
    this.canvas.width = GFX.W; this.canvas.height = GFX.H;
    this.ctx = this.canvas.getContext('2d');
    this._unsubFrame = GFX.bus.onFrame((now, dt) => { if (this.recording) this.compose(); });
  },
  compose() {
    const c = this.ctx;
    c.drawImage(GFX.video, 0, 0, GFX.W, GFX.H);
    c.save();
    c.translate(GFX.W, 0); c.scale(-1, 1);      // 与预览一致的镜像
    c.drawImage(GFX.overlay, 0, 0);
    c.restore();
  },
  async toggle() {
    if (this.recording) { this.stop(); return; }
    try {
      this.init();
      // 视频轨 = 合成画面（video+特效），音频轨 = 麦克风（若吹气模式已开启）
      const tracks = [...this.canvas.captureStream(30).getVideoTracks()];
      const modeMist = GFX.modes[2];
      if (modeMist && modeMist.stream) tracks.push(...modeMist.stream.getAudioTracks());
      const stream = new MediaStream(tracks);
      const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4']
        .find(m => MediaRecorder.isTypeSupported(m)) || '';
      this.media = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      this.chunks = [];
      this.media.ondataavailable = (e) => { if (e.data.size) this.chunks.push(e.data); };
      this.media.onstop = () => {
        const type = (this.media && this.media.mimeType) || 'video/webm';
        const ext = type.includes('mp4') ? 'mp4' : 'webm';
        const blob = new Blob(this.chunks, { type });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `gesturefx_${Date.now()}.${ext}`;
        a.click();
        GFX.toast('视频已保存 🎬', 2000);
      };
      this.media.start(200);
      this.recording = true;
      $('recBtn').classList.add('recording');
      $('recBtn').textContent = '⏹ 停止录制';
    } catch (e) {
      GFX.toast('录制失败：' + e.message, 2500);
    }
  },
  stop() {
    if (this.media && this.media.state !== 'inactive') this.media.stop();
    this.recording = false;
    $('recBtn').classList.remove('recording');
    $('recBtn').textContent = '⏺ 录制';
  },
  shot() {
    this.init();
    this.compose();
    const a = document.createElement('a');
    a.href = this.canvas.toDataURL('image/png');
    a.download = `gesturefx_${Date.now()}.png`;
    a.click();
    GFX.toast('截图已保存 📸', 1600);
  },
};

// ============================================================
// 性能统计面板
// ============================================================
const statsPanel = {
  lastUpdate: 0,
  onFrame(now) {
    if (now - this.lastUpdate < RENDER.STATS_INTERVAL_MS) return;
    this.lastUpdate = now;
    const s = GFX.state;
    const m0 = GFX.hands[0], m1 = GFX.hands[1];
    const g0 = m0 ? m0.gesture : '-', g1 = m1 ? m1.gesture : '-';
    const rows = [
      ['模型状态', GFX.state.modelProgress || '就绪'],
      ['渲染 FPS', s.fpsRender],
      ['推理 FPS', s.fpsInfer],
      ['推理耗时', s.inferMs.toFixed(1) + ' ms'],
      ['加速后端', s.delegate],
      ['手数', s.handCount],
      ['手势 L', g0 + (m0 ? ` (捏合${s.pinchVals[0].toFixed(2)})` : '')],
      ['手势 R', g1 + (m1 ? ` (捏合${s.pinchVals[1].toFixed(2)})` : '')],
      ['能量', (s.energy * 100).toFixed(0) + '%'],
      ['变焦', 'x' + s.zoom.toFixed(2)],
      ['麦克风', s.audioReady ? (s.blowing ? '吹气中 💨' : '待命') : (s.audioLevel > 0 ? '校准中' : '未开启')],
    ];
    $('statsBody').innerHTML = rows.map(([k, v]) =>
      `<div class="row"><span>${k}</span><span class="val">${v}</span></div>`).join('') +
      `<div class="bar-wrap"><div class="bar" style="width:${Math.min(s.audioLevel / 0.25, 1) * 100}%"></div></div>` +
      `<div class="row"><span>噪声基线</span><span class="val">${s.audioBaseline.toFixed(3)}</span></div>` +
      `<div class="row"><span>吹气阈值</span><span class="val">${s.audioThreshold.toFixed(3)}</span></div>`;
  },
};

// ============================================================
// UI 绑定
// ============================================================
function buildUI() {
  // 模式按钮
  const mb = $('modeBtns');
  GFX.modes.forEach((m, i) => {
    const b = document.createElement('button');
    b.textContent = `${i + 1} ${m.name}`;
    b.onclick = () => GFX.setMode(i);
    mb.appendChild(b);
  });
  // 工具按钮
  $('colorBtn').onclick = () => {
    const w = GFX.modes[3];
    if (w && w.colorIdx !== undefined) { w.colorIdx++; GFX.toast('颜色已切换', 900); }
    else GFX.toast('切换到「指尖写字」模式可调整颜色', 1800);
  };
  $('clearBtn').onclick = () => {
    GFX.clearAll();
    const w = GFX.modes[3];
    if (w && w.clear) w.clear();
  };
  $('shotBtn').onclick = () => recorder.shot();
  $('recBtn').onclick = () => recorder.toggle();
  $('statsBtn').onclick = () => {
    $('stats').classList.toggle('hidden');
    $('statsBtn').classList.toggle('active');
  };
  $('statsBtn').classList.add('active');   // 默认打开（诊断用）
  $('helpBtn').onclick = () => $('helpModal').classList.remove('hidden');
  $('helpClose').onclick = () => $('helpModal').classList.add('hidden');

  // 注册钩子
  GFX.bus.onFrame((n, d) => twoHand.onFrame(n, d));
  GFX.bus.onFrame((n, d) => sequences.onFrame(n, d));
  // 统计面板由 enhance.js 接管（DOM diff 版本）
  GFX.bus.onGesture((e) => sequences.onGestureEvent(e));
  recorder.init();
}

window.addEventListener('DOMContentLoaded', buildUI);
export { recorder };
