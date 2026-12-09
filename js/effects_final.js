/**
 * GestureFX effects.js —— 五个手势特效模式
 * 每个模式 = {name, hint, onEnter, onExit, update, draw}
 * 坐标系说明：所有绘制发生在"镜像变换"内（core 主循环统一应用），
 * 直接使用视频帧坐标系（landmark.x * W），呈现自动左右对齐。
 */

import { GFX } from './app.js';
import { GESTURE } from './config.js';

const PALETTE = ['#f78166', '#58a6ff', '#3fb950', '#d2a8ff', '#ffd166', '#ff6b8b'];

// 滤镜列表（模式一取景框内轮换）
const FILTERS = [
  { name: '彩色', css: 'none' },
  { name: '冷蓝', css: 'hue-rotate(160deg) saturate(1.35)', tint: 'rgba(70,130,220,0.30)' },
  { name: '暖阳', css: 'sepia(0.45) saturate(1.4)', tint: 'rgba(255,160,60,0.28)' },
  { name: '黑白', css: 'grayscale(1) contrast(1.15)', tint: '#808080', tintMode: 'color' },
  { name: '复古', css: 'sepia(0.7) contrast(0.92) brightness(1.06)', tint: 'rgba(230,180,90,0.35)' },
  { name: '反色', css: 'invert(1)', tint: '#808080', tintMode: 'color' },
];
// iOS Safari 18 之前不支持 canvas ctx.filter：检测能力并准备色罩降级
const FILTER_OK = (() => {
  try {
    const c = document.createElement('canvas').getContext('2d');
    c.filter = 'blur(1px)';
    return c.filter === 'blur(1px)';
  } catch (e) { return false; }
})();

// ============================================================
// 模式 0：取景框滤镜（四指尖连线成框，框内实时滤镜）
// ============================================================
const modeViewfinder = {
  name: '取景框滤镜',
  hint: '单手张开：四指尖连线成取景框，捏合切换滤镜',
  filterIdx: 0,
  draw(ctx, dt) {
    const hand = GFX.hands.find(h => h.gesture === 'open') || GFX.hands[0];
    if (!hand) return;
    const lm = hand.landmarks;
    const pts = [4, 8, 12, 20].map(i => ({ x: lm[i].x * GFX.W, y: lm[i].y * GFX.H }));
    // 金色虚线框
    ctx.save();
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 8]);
    ctx.beginPath();
    pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
    // 四角括号
    ctx.setLineDash([]);
    ctx.lineWidth = 4;
    const corners = [[pts[0], pts[1], pts[3]], [pts[1], pts[0], pts[2]], [pts[2], pts[1], pts[3]], [pts[3], pts[0], pts[2]]];
    corners.forEach(([c, a, b]) => {
      const d1 = norm(sub(a, c), 22), d2 = norm(sub(b, c), 22);
      ctx.beginPath();
      ctx.moveTo(c.x - d1.x, c.y - d1.y); ctx.lineTo(c.x, c.y); ctx.lineTo(c.x - d2.x, c.y - d2.y);
      ctx.stroke();
    });
    // 框内滤镜：裁剪区域后重新绘制视频帧（不支持的浏览器用色罩降级）
    if (hand.gesture === 'open' && isQuadValid(pts)) {
      const f = FILTERS[this.filterIdx];
      ctx.save();
      ctx.beginPath();
      pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
      ctx.clip();
      if (FILTER_OK && f.css !== 'none') ctx.filter = f.css;
      ctx.drawImage(GFX.video, 0, 0, GFX.W, GFX.H);
      ctx.filter = 'none';
      if (!FILTER_OK && f.css !== 'none' && f.tint) {
        ctx.globalCompositeOperation = f.tintMode || 'source-over';
        ctx.fillStyle = f.tint;
        ctx.fillRect(0, 0, GFX.W, GFX.H);
        ctx.globalCompositeOperation = 'source-over';
      }
      ctx.restore();
      unmirrorText(ctx, () => {
        ctx.fillStyle = 'rgba(255,209,102,0.9)';
        ctx.font = 'bold 16px "Microsoft YaHei"';
        ctx.fillText(f.name + (FILTER_OK ? '' : '（简化）'), GFX.W - pts[1].x, pts[1].y - 16);
      });
    }
    ctx.restore();
  },
};
function sub(a, b) { return { x: a.x - b.x, y: a.y - b.y }; }
function norm(v, len) { const m = Math.hypot(v.x, v.y) || 1; return { x: (v.x / m) * len, y: (v.y / m) * len }; }
/** 在镜像变换内绘制不翻转的文字（局部反向变换） */
function unmirrorText(ctx, fn) {
  ctx.save();
  ctx.translate(GFX.W, 0);
  ctx.scale(-1, 1);
  fn();
  ctx.restore();
}
function isQuadValid(pts) {
  // 面积下限，防止四指并拢时畸变
  const area = Math.abs((pts[1].x - pts[0].x) * (pts[3].y - pts[0].y) - (pts[3].x - pts[0].x) * (pts[1].y - pts[0].y));
  return area > GESTURE.VIEWFINDER_MIN_AREA;
}

// ============================================================
// 模式 1：捏合烟花（捏合瞬间在指尖爆发粒子）
// ============================================================
const modeFirework = {
  name: '捏合烟花',
  hint: '捏合（拇指+食指）一次：指尖爆出一簇烟花',
  theme: 0,
  themes: [
    { colors: ['#ffd166', '#ff6b8b', '#f78166'], shape: 'circle' },
    { colors: ['#ff6b8b', '#d2a8ff'], shape: 'heart' },
    { colors: ['#ffd166', '#f0f6fc'], shape: 'star' },
  ],
  onEnter() {
    this._h = (e) => {
      if (e.type !== 'pinchStart') return;
      const lm = e.hand.landmarks;
      const x = ((lm[4].x + lm[8].x) / 2) * GFX.W;
      const y = ((lm[4].y + lm[8].y) / 2) * GFX.H;
      const t = this.themes[this.theme % this.themes.length];
      GFX.spawnParticles(x, y, { count: 30, colors: t.colors, shape: t.shape, speed: 4, size: t.shape === 'circle' ? 5 : 11 });
    };
    this._unsub = GFX.bus.onGesture(e => this._h(e));
    GFX.toast('捏合手指试试 ✨', 2200);
  },
  onExit() {
    if (this._unsub) { this._unsub(); this._unsub = null; }
  },
  draw(ctx) {
    // 无需额外绘制，粒子层已通用
  },
};

// ============================================================
// 模式 2：吹气水雾（麦克风检测呼气 + 人脸嘴部定位）
// ============================================================
const modeMist = {
  name: '吹气水雾',
  hint: '进入后保持安静 3 秒校准，然后对着麦克风吹气 💨',
  audioCtx: null, analyser: null, data: null, stream: null,
  calibrating: false, samples: [],
  onEnter() { this.startMic(); if (GFX.ensureFace) GFX.ensureFace(); },
  onExit() {
    GFX.faceLandmarkerEnabled = false;
    GFX.state.audioReady = false;
    GFX.state.blowing = false;
  },
  async startMic() {
    try {
      if (!this.audioCtx) {
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        this.audioCtx = new AudioContext();
        const src = this.audioCtx.createMediaStreamSource(this.stream);
        this.analyser = this.audioCtx.createAnalyser();
        this.analyser.fftSize = 512;
        src.connect(this.analyser);
        this.data = new Uint8Array(this.analyser.frequencyBinCount);
      }
      if (this.audioCtx.state === 'suspended') await this.audioCtx.resume();
      // 校准：前 3 秒采集环境噪声
      this.calibrating = true;
      this.samples = [];
      GFX.faceLandmarkerEnabled = true;
      GFX.toast('校准中：请保持安静 3 秒…', 3000);
      setTimeout(() => {
        this.calibrating = false;
        if (!this.samples.length) { GFX.toast('麦克风无数据，请检查权限后重进本模式', 3000); return; }
        const sorted = [...this.samples].sort((a, b) => a - b);
        const median = sorted[(sorted.length / 2) | 0];
        let sq = 0;
        this.samples.forEach(v => (sq += (v - median) ** 2));
        const std = Math.sqrt(sq / this.samples.length);
        GFX.state.audioBaseline = median;
        GFX.state.audioThreshold = median + std * 3 + 0.02;
        GFX.state.audioReady = true;
        GFX.toast('校准完成，对着麦克风吹气吧 💨', 2200);
      }, 3000);
    } catch (e) {
      GFX.toast('麦克风不可用，无法体验吹气特效', 3000);
    }
  },
  update() {
    if (!this.analyser) return;
    this.analyser.getByteFrequencyData(this.data);
    // 低频段平均（呼气以低频为主）
    let sum = 0;
    const bins = 24;
    for (let i = 0; i < bins; i++) sum += this.data[i];
    GFX.state.audioLevel = sum / bins / 255;
    if (this.calibrating) { this.samples.push(GFX.state.audioLevel); return; }
    GFX.state.blowing = GFX.state.audioReady && GFX.state.audioLevel > GFX.state.audioThreshold;
    if (GFX.state.blowing) {
      // 嘴部位置：人脸 13/14 号点（上下唇中心）均值；无脸则画面中上
      let mx = GFX.W / 2, my = GFX.H / 3;
      if (GFX.face) {
        const lm = GFX.face.landmarks;
        mx = ((lm[13].x + lm[14].x) / 2) * GFX.W;
        my = ((lm[13].y + lm[14].y) / 2) * GFX.H;
      }
      GFX.spawnParticles(mx, my, {
        count: 6, colors: ['rgba(255,255,255,0.16)', 'rgba(190,225,255,0.18)'],
        size: 26, speed: 2, spread: 0.5, angle: 0, rise: 0.8, decay: 0.02, drift: 0.3,
      });
    }
  },
  draw(ctx) {
    if (this.calibrating) {
      ctx.fillStyle = 'rgba(13,17,23,0.75)';
      ctx.fillRect(0, GFX.H / 2 - 34, GFX.W, 68);
      unmirrorText(ctx, () => {
        ctx.fillStyle = '#e6edf3';
        ctx.font = 'bold 20px "Microsoft YaHei"';
        ctx.textAlign = 'center';
        ctx.fillText('🎤 校准中：请保持安静 3 秒', GFX.W / 2, GFX.H / 2 + 7);
        ctx.textAlign = 'left';
      });
    }
    // 麦克风电平条：仅校准期间显示，避免常驻干扰画面
    if (this.calibrating) {
      ctx.fillStyle = 'rgba(13,17,23,0.6)';
      ctx.fillRect(16, GFX.H - 34, 180, 16);
      const w = Math.min(GFX.state.audioLevel / 0.25, 1) * 176;
      ctx.fillStyle = '#58a6ff';
      ctx.fillRect(18, GFX.H - 32, w, 12);
      unmirrorText(ctx, () => {
        ctx.fillStyle = '#e6edf3';
        ctx.font = '12px Consolas';
        ctx.fillText('mic', GFX.W - 200, GFX.H - 21);
      });
    }
  },
};

// ============================================================
// 模式 3：指尖写字（食指即笔，握拳清空，短点两次换色）
// ============================================================
const modeWrite = {
  name: '指尖写字',
  hint: '伸出食指移动即写字（像用笔）| 握拳 0.6 秒清空 | 快速捏合两次换颜色',
  colorIdx: 0,
  strokes: [],
  current: null,
  onEnter() {
    this.snap = document.createElement('canvas');
    this.snap.width = GFX.W; this.snap.height = GFX.H;
    this.snapCtx = this.snap.getContext('2d');
    this._fistT = 0; this._lastTap = 0;
  },
  onExit() {},
  stampStroke(stroke) { drawStroke(this.snapCtx, stroke); },
  clear() {
    this.strokes = [];
    this.current = null;
    this.snapCtx.clearRect(0, 0, GFX.W, GFX.H);
  },
  draw(ctx, dt) {
    const hand = GFX.hands[0];
    const pointing = !!(hand && hand.gesture === 'point');
    // 指点状态 = 书写中：食指尖为笔尖
    if (pointing) {
      const tip = hand.landmarks[8];
      const p = { x: tip.x * GFX.W, y: tip.y * GFX.H };
      if (!this.current) {
        this.current = { points: [p], color: PALETTE[this.colorIdx % PALETTE.length], t0: performance.now() };
      } else {
        const last = this.current.points[this.current.points.length - 1];
        if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 2) this.current.points.push(p);
      }
    } else if (this.current) {
      // 离开指点 = 一笔完成：落章 + 短笔画双击换色
      if (this.current.points.length > 2) {
        this.strokes.push(this.current);
        this.stampStroke(this.current);
        if (this.current.points.length < 15 && performance.now() - this.current.t0 < 300) {
          const now = performance.now();
          if (this._lastTap && now - this._lastTap < 600) {
            this.colorIdx++;
            GFX.toast('颜色已切换', 900);
            this._lastTap = 0;
          } else this._lastTap = now;
        }
      }
      this.current = null;
    }
    // 握拳 hold 0.6s 清空
    if (hand && hand.gesture === 'fist') {
      this._fistT = (this._fistT || 0) + dt;
      if (this._fistT > 0.6) { this.clear(); GFX.toast('已清空 ✍️', 1000); this._fistT = -999; }
    } else this._fistT = 0;
    // 绘制：已落章内容 + 当前笔画 + 笔尖光标
    ctx.clearRect(0, 0, GFX.W, GFX.H);
    ctx.drawImage(this.snap, 0, 0);
    if (this.current) drawStroke(ctx, this.current);
    if (pointing && hand) {
      const tip = hand.landmarks[8];
      ctx.fillStyle = PALETTE[this.colorIdx % PALETTE.length];
      ctx.beginPath();
      ctx.arc(tip.x * GFX.W, tip.y * GFX.H, 9, 0, Math.PI * 2);
      ctx.fill();
    }
  },
};
function drawStroke(ctx, stroke) {
  if (stroke.points.length < 2) return;
  ctx.strokeStyle = stroke.color;
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  const pts = stroke.points;
  ctx.moveTo(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2, my = (pts[i].y + pts[i + 1].y) / 2;
    ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
  }
  ctx.stroke();
}

// ============================================================
// 模式 4：定格拍照（OK 手势：掌心区域定格为拍立得）
// ============================================================
const modePhoto = {
  name: '定格拍照',
  hint: '做出 OK 手势（捏合+三指伸直）保持半秒：拍立得定格 📷',
  hold: 0, cooldown: 0,
  update(dt) {
    const hand = GFX.hands[0];
    if (hand && hand.gesture === 'ok' && this.cooldown <= 0) {
      this.hold += dt;
      if (this.hold > 0.4) { this.takePhoto(hand); this.hold = 0; this.cooldown = 1.6; }
    } else this.hold = 0;
    this.cooldown = Math.max(0, this.cooldown - dt);
  },
  takePhoto(hand) {
    const side = Math.min(Math.max(hand.scale * GFX.W * 3.2, 140), GFX.W * 0.6);
    const cx = hand.center.x * GFX.W, cy = hand.center.y * GFX.H;
    const f = FILTERS[(Math.random() * FILTERS.length) | 0];
    // 拍立得画布
    const photo = document.createElement('canvas');
    const pw = 240, border = 18;
    photo.width = pw; photo.height = pw + 44;
    const pc = photo.getContext('2d');
    pc.fillStyle = '#f6f3ec';
    pc.fillRect(0, 0, photo.width, photo.height);
    pc.save();
    pc.filter = f.css;
    pc.beginPath();
    pc.rect(border, border, pw - border * 2, pw - border * 2);
    pc.clip();
    // 镜像绘制人像（与预览一致）
    pc.translate(photo.width, 0); pc.scale(-1, 1);
    pc.drawImage(GFX.video, cx - side / 2, cy - side / 2, side, side, border, border, pw - border * 2, pw - border * 2);
    pc.restore();
    pc.fillStyle = '#555';
    pc.font = 'italic 13px "Microsoft YaHei"';
    const d = new Date();
    pc.fillText(`${d.getMonth() + 1}-${d.getDate()} ${f.name}`, border, photo.height - 10);
    // 加入相片栏
    const url = photo.toDataURL('image/jpeg', 0.9);
    const div = document.createElement('div');
    div.className = 'photo';
    div.style.setProperty('--rot', (Math.random() * 8 - 4).toFixed(1) + 'deg');
    const img = document.createElement('img');
    img.src = url;
    img.title = '点击下载';
    img.onclick = () => {
      const a = document.createElement('a');
      a.href = url; a.download = `gesturefx_${Date.now()}.jpg`; a.click();
    };
    div.appendChild(img);
    document.getElementById('photoStrip').appendChild(div);
    document.getElementById('photoStrip').classList.remove('hidden');
    GFX.spawnParticles(cx, cy, { count: 18, colors: ['#ffd166', '#f6f3ec'], shape: 'star', speed: 3 });
    GFX.toast('咔嚓！已定格 📷 点击下方照片可保存', 2200);
  },
  draw(ctx) {
    // OK 手势进度提示
    const hand = GFX.hands[0];
    if (hand && hand.gesture === 'ok' && this.cooldown <= 0) {
      const cx = hand.center.x * GFX.W, cy = (hand.center.y * GFX.H) - 50;
      ctx.fillStyle = 'rgba(13,17,23,0.7)';
      ctx.fillRect(cx - 40, cy - 8, 80, 8);
      ctx.fillStyle = '#3fb950';
      ctx.fillRect(cx - 40, cy - 8, 80 * Math.min(this.hold / 0.4, 1), 8);
    }
  },
};

// ============================================================
// 注册模式
// ============================================================
GFX.modes.push(modeViewfinder, modeFirework, modeMist, modeWrite, modePhoto);
export { FILTERS, PALETTE };
