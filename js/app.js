/**
 * GestureFX app.js —— 应用编排层（ES Module 架构 v2.0）
 * 职责：摄像头采集、模型加载调度、主循环、模式切换、UI 启动遮罩。
 * 架构：状态在 store.js，常量在 config.js，手势判定在 gestures.js，
 *       资源加载在 loader.js，特效在 effects.js，增强在 extras.js。
 */
import { APP_VERSION, ENV, HAND_CONNECTIONS, RENDER, LOADER } from './config.js';
import { state, runtime, bus, spawnParticles, updateParticles, clearParticles, adaptParticleBudget } from './store.js';
import { GestureStabilizer } from './gestures.js';
import { createLandmarkers, rebuildCPU } from './loader.js';

const stabilizers = [new GestureStabilizer(), new GestureStabilizer()];
let toastTimer = null;
function toast(msg, ms = 1800) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), ms);
}

const GFX = {
  version: APP_VERSION, state, runtime, bus,
  get hands() { return runtime.hands; },
  get modes() { return runtime.modes; },
  get W() { return runtime.W; },
  get H() { return runtime.H; },
  get overlayCtx() { return runtime.overlayCtx; },
  toast, spawnParticles, setMode, nextMode,
  clearAll() {
    if (runtime.writingCtx) runtime.writingCtx.clearRect(0, 0, runtime.W, runtime.H);
    clearParticles(); toast('已清空画面');
  },
};
window.GFX = GFX;
export { GFX };

export function setMode(i) {
  const modes = runtime.modes;
  if (!modes.length) return;
  const prev = modes[state.modeIndex];
  if (prev && prev.onExit) prev.onExit();
  state.modeIndex = ((i % modes.length) + modes.length) % modes.length;
  const m = modes[state.modeIndex];
  if (m.onEnter) m.onEnter();
  document.getElementById('modeName').textContent = `${state.modeIndex + 1}. ${m.name}`;
  document.getElementById('modeHint').textContent = m.hint;
  document.querySelectorAll('#modeBtns button').forEach((b, bi) => b.classList.toggle('active', bi === state.modeIndex));
}
export function nextMode(delta = 1) { setMode(state.modeIndex + delta); }

function drawSkeleton(ctx, lm) {
  ctx.strokeStyle = 'rgba(88,166,255,0.4)'; ctx.lineWidth = 2;
  ctx.beginPath();
  for (const [a, b] of HAND_CONNECTIONS) {
    ctx.moveTo(lm[a].x * runtime.W, lm[a].y * runtime.H);
    ctx.lineTo(lm[b].x * runtime.W, lm[b].y * runtime.H);
  }
  ctx.stroke();
  ctx.fillStyle = 'rgba(88,166,255,0.75)';
  for (const p of lm) { ctx.beginPath(); ctx.arc(p.x * runtime.W, p.y * runtime.H, 3, 0, Math.PI * 2); ctx.fill(); }
}
function drawBanner(ctx, text, y) {
  ctx.save(); ctx.translate(runtime.W, 0); ctx.scale(-1, 1);
  ctx.font = 'bold 18px "Microsoft YaHei", sans-serif';
  const w = ctx.measureText(text).width + 44;
  ctx.fillStyle = 'rgba(13,17,23,0.78)';
  ctx.fillRect(runtime.W / 2 - w / 2, y, w, 44);
  ctx.fillStyle = '#e6edf3'; ctx.textAlign = 'center';
  ctx.fillText(text, runtime.W / 2, y + 28); ctx.restore();
}

let handLandmarker = null, faceLandmarker = null, filesetRef = null, handUrlRef = '';
let lastVideoTime = -1, lastFrameT = performance.now(), fpsAcc = 0, fpsN = 0;
let detectFailCount = 0, rebuilding = false, noHandT = 0, gpuEmptySince = 0;
function resetHand(i) { state.pinchVals[i] = 0; stabilizers[i].reset(); }

async function rebuildWithCPU() {
  if (rebuilding || !filesetRef) return;
  rebuilding = true;
  toast('识别异常，正在切换兼容模式…', 4000);
  try {
    const old = handLandmarker;
    handLandmarker = await rebuildCPU(filesetRef, handUrlRef);
    state.delegate = 'CPU';
    if (old && old.close) old.close();
    detectFailCount = 0;
    toast('兼容模式已就绪', 1500);
  } catch (e) { console.error('CPU rebuild failed:', e); }
  rebuilding = false;
}

async function loop() {
  const now = performance.now();
  const dt = Math.min((now - lastFrameT) / 1000, 0.05);
  lastFrameT = now;
  fpsAcc += dt; fpsN++;
  if (fpsAcc >= RENDER.FPS_SAMPLE_MS / 1000) {
    state.fpsRender = Math.round(fpsN / fpsAcc);
    adaptParticleBudget(state.fpsRender);
    fpsAcc = 0; fpsN = 0;
  }
  const video = runtime.video;
  if (video.readyState >= 2 && video.videoWidth) {
    if (video.currentTime !== lastVideoTime && handLandmarker) {
      lastVideoTime = video.currentTime;
      const t0 = performance.now();
      if (runtime.detectCanvas.width !== video.videoWidth || runtime.detectCanvas.height !== video.videoHeight) {
        runtime.detectCanvas.width = video.videoWidth;
        runtime.detectCanvas.height = video.videoHeight;
      }
      runtime.detectCtx.drawImage(video, 0, 0, runtime.detectCanvas.width, runtime.detectCanvas.height);
      let res = null;
      try { res = handLandmarker.detectForVideo(runtime.detectCanvas, now); detectFailCount = 0; }
      catch (e) {
        detectFailCount++; console.error('hand detect failed:', e);
        if (detectFailCount >= 20) await rebuildWithCPU();
      }
      runtime.face = null;
      if (GFX.faceLandmarkerEnabled && faceLandmarker) {
        try {
          const fres = faceLandmarker.detectForVideo(runtime.detectCanvas, now + 0.1);
          runtime.face = fres.faceLandmarks?.[0] ? { landmarks: fres.faceLandmarks[0] } : null;
        } catch (e) { console.error('face detect failed:', e); }
      }
      state.inferMs = performance.now() - t0;
      state.fpsInfer = Math.round(1000 / Math.max(state.inferMs, 8));
      state.handCount = res?.landmarks?.length || 0;
      const nextHands = [];
      try {
        (res?.landmarks || []).forEach((lm, i) => {
          const handedness = res.handednesses?.[i]?.[0]?.categoryName || '?';
          const { hand, events } = stabilizers[i].update({ landmarks: lm, handedness }, now);
          state.pinchVals[i] = hand.pinch;
          nextHands.push(hand);
          events.forEach(e => bus.emitGesture({ ...e, handIdx: i, t: now }));
        });
      } catch (e) { console.error('updateHand failed:', e); }
      runtime.hands = nextHands;
      if (runtime.hands.length < 1) resetHand(0);
      if (runtime.hands.length < 2) resetHand(1);
      if (state.delegate === 'GPU' && !rebuilding && ENV.delegate !== 'GPU') {
        if (state.handCount === 0) {
          if (!gpuEmptySince) gpuEmptySince = now;
          else if (now - gpuEmptySince > LOADER.GPU_EMPTY_MS) {
            gpuEmptySince = 0; state.delegate = 'CPU';
            toast('GPU 识别无响应，切换兼容模式…', 3000);
            rebuildWithCPU();
          }
        } else gpuEmptySince = 0;
      }
    }
    const ctx = runtime.overlayCtx;
    ctx.clearRect(0, 0, runtime.W, runtime.H);
    ctx.save(); ctx.translate(runtime.W, 0); ctx.scale(-1, 1);
    const mode = runtime.modes[state.modeIndex];
    if (mode && mode.update) mode.update(dt);
    if (mode && mode.draw) mode.draw(ctx, dt);
    updateParticles(ctx, dt);
    if (GFX.showSkeleton !== false) for (const hand of runtime.hands) drawSkeleton(ctx, hand.landmarks);
    if (!handLandmarker && state.modelProgress) drawBanner(ctx, state.modelProgress + '，首次较慢，完成后秒开', RENDER.DRAW_BANNER_Y);
    if (runtime.hands.length === 0) {
      noHandT += dt;
      if (noHandT > RENDER.NO_HAND_HINT_MS / 1000) drawBanner(ctx, '未检测到手：请让手掌完整进入画面', 66);
    } else noHandT = 0;
    ctx.restore();
    bus.emitFrame(now, dt);
  }
}
function safeLoop() {
  loop().catch(e => console.error('loop frame error:', e));
  requestAnimationFrame(safeLoop);
}

async function init() {
  runtime.video = document.getElementById('video');
  runtime.overlay = document.getElementById('overlay');
  runtime.writing = document.getElementById('writing');
  runtime.overlayCtx = runtime.overlay.getContext('2d');
  runtime.writingCtx = runtime.writing.getContext('2d');
  const loadingText = document.getElementById('loadingText');
  const setText = (t) => (loadingText.textContent = t);
  runtime.detectCanvas = document.createElement('canvas');
  runtime.detectCtx = runtime.detectCanvas.getContext('2d', { willReadFrequently: true });

  function layoutStage() {
    const stage = document.getElementById('stage');
    if (!stage || !runtime.W || !runtime.H) return;
    const sw = stage.clientWidth, sh = stage.clientHeight;
    if (!sw || !sh) return;
    const ar = runtime.W / runtime.H;
    let w = sw, h = sw / ar;
    if (h > sh) { h = sh; w = sh * ar; }
    const left = (sw - w) / 2, top = (sh - h) / 2;
    for (const el of [runtime.video, runtime.overlay, runtime.writing]) {
      el.style.width = w + 'px'; el.style.height = h + 'px';
      el.style.left = left + 'px'; el.style.top = top + 'px';
    }
  }
  GFX.layoutStage = layoutStage;

  try {
    setText('正在请求摄像头权限…');
    const stream = await navigator.mediaDevices.getUserMedia({
      video: ENV.isMobile
        ? { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' }
        : { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
    });
    runtime.video.srcObject = stream;
    await Promise.race([
      new Promise((res, rej) => { runtime.video.onloadedmetadata = () => res(); runtime.video.onerror = () => rej(new Error('摄像头视频流异常')); }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('摄像头流启动超时')), LOADER.CAMERA_TIMEOUT_MS)),
    ]);
    runtime.video.play();
    runtime.W = runtime.video.videoWidth || 1280;
    runtime.H = runtime.video.videoHeight || 720;
    runtime.overlay.width = runtime.W; runtime.overlay.height = runtime.H;
    runtime.writing.width = runtime.W; runtime.writing.height = runtime.H;
    runtime.video.style.transform = 'scaleX(-1)';
    layoutStage();
    window.addEventListener('resize', layoutStage);
    window.addEventListener('orientationchange', () => setTimeout(layoutStage, 300));
    document.getElementById('loading').classList.add('hidden');
    if (ENV.isWechat) setTimeout(() => toast('微信内置浏览器兼容性差，建议系统浏览器打开', 5000), 600);
    requestAnimationFrame(() => { if (!runtime.modes.length) setTimeout(() => setMode(0), 100); else setMode(0); });
    requestAnimationFrame(safeLoop);
    try {
      const result = await createLandmarkers((msg) => { state.modelProgress = msg; });
      handLandmarker = result.hand; faceLandmarker = result.face;
      filesetRef = result.fileset; handUrlRef = result.handUrl;
      state.delegate = result.delegate; state.modelProgress = '';
      toast('全部模型就绪：把手伸进画面试试！', 2600);
    } catch (err) {
      state.modelProgress = '模型加载失败：' + (err.message || err.name);
      toast('模型加载失败，请刷新重试：' + (err.message || err.name), 5000);
      console.error(err);
    }
  } catch (err) {
    const m = String(err.message || err.name || '');
    setText('出错了：' + m + (m.includes('Permission') || m.includes('NotAllowed')
      ? '。请允许摄像头权限后刷新重试。' : '。请刷新重试。'));
    console.error(err);
  }
}
window.addEventListener('DOMContentLoaded', () => {
  const btn = document.getElementById('startBtn');
  btn.addEventListener('click', init);
  loadingText.textContent = '点击下方按钮，允许摄像头后开始';
  btn.classList.remove('hidden');
  if (window.__userWantsStart) { window.__userWantsStart = false; init(); }
});
