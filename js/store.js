/**
 * GestureFX store.js —— 单一状态源 + 粒子系统
 * 职责：集中运行时状态、粒子池、跨模块事件总线。
 * 设计：显式 import 替代 window 全局，模块边界清晰。
 */
import { GESTURE, RENDER, APP_VERSION } from './config.js';

export const state = {
  modeIndex: 0,
  energy: 0.5,
  zoom: 1,
  audioLevel: 0,
  audioBaseline: 0,
  audioThreshold: 0,
  audioReady: false,
  blowing: false,
  fpsRender: 0,
  fpsInfer: 0,
  inferMs: 0,
  delegate: '-',
  modelProgress: '准备加载识别模型',
  handCount: 0,
  version: APP_VERSION,
};

/** 最新检测结果（每帧覆盖） */
export const runtime = {
  video: null, overlay: null, writing: null,
  overlayCtx: null, writingCtx: null, detectCanvas: null, detectCtx: null,
  hands: [], face: null,
  W: 640, H: 480,
  modes: [],
  pinchVals: [0, 0],
};

/** 事件总线：模块通过 subscribe 注册，替代全局 hooks 数组 */
export const bus = {
  frame: new Set(),
  gesture: new Set(),
  onFrame(fn) { this.frame.add(fn); return () => this.frame.delete(fn); },
  onGesture(fn) { this.gesture.add(fn); return () => this.gesture.delete(fn); },
  emitFrame(now, dt) { this.frame.forEach(fn => { try { fn(now, dt); } catch (e) { console.error('frame hook:', e); } }); },
  emitGesture(e) { this.gesture.forEach(fn => { try { fn(e); } catch (err) { console.error('gesture hook:', err); } }); },
};

// ==================== 粒子系统（对象池 + 批量绘制） ====================
const particles = [];
const pool = [];

export function spawnParticles(x, y, opts = {}) {
  const n = Math.round((opts.count || 24) * (0.5 + state.energy));
  for (let i = 0; i < n; i++) {
    const ang = opts.angle !== undefined
      ? opts.angle + (Math.random() - 0.5) * (opts.spread || 0.8)
      : Math.random() * Math.PI * 2;
    const speed = (opts.speed || 3) * (0.4 + Math.random() * 1.2) * (0.5 + state.energy);
    const p = pool.pop() || {};
    p.x = x; p.y = y;
    p.vx = Math.cos(ang) * speed;
    p.vy = Math.sin(ang) * speed - (opts.rise || 0);
    p.life = 1;
    p.decay = opts.decay || 0.016 + Math.random() * 0.012;
    p.size = (opts.size || 5) * (0.6 + Math.random() * 0.8);
    p.color = opts.colors ? opts.colors[(Math.random() * opts.colors.length) | 0] : '#f78166';
    p.shape = opts.shape || 'circle';
    p.drift = opts.drift || 0;
    particles.push(p);
  }
  if (particles.length > RENDER.MAX_PARTICLES) {
    const removed = particles.splice(0, particles.length - RENDER.MAX_PARTICLES);
    for (const p of removed) if (pool.length < 100) pool.push(p);
  }
}

function drawHeart(ctx, x, y, s) {
  ctx.save(); ctx.translate(x, y); ctx.scale(s / 12, s / 12);
  ctx.beginPath(); ctx.moveTo(0, 4);
  ctx.bezierCurveTo(-12, -6, -6, -14, 0, -6);
  ctx.bezierCurveTo(6, -14, 12, -6, 0, 4);
  ctx.fill(); ctx.restore();
}

function drawStar(ctx, x, y, r, points) {
  ctx.save(); ctx.translate(x, y); ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const rr = i % 2 === 0 ? r : r * 0.45;
    const a = (i * Math.PI) / points - Math.PI / 2;
    i === 0 ? ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr) : ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath(); ctx.fill(); ctx.restore();
}

export function updateParticles(ctx, dt) {
  const step = dt * 60;
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx * step; p.y += p.vy * step;
    p.vx += p.drift * step;
    p.vy += RENDER.PARTICLE_GRAVITY * step;
    p.life -= p.decay * step;
    if (p.life <= 0 || p.y > runtime.H + 20) {
      particles.splice(i, 1);
      if (pool.length < 100) pool.push(p);
      continue;
    }
    ctx.globalAlpha = Math.max(p.life, 0);
    ctx.fillStyle = p.color;
    if (p.shape === 'heart') drawHeart(ctx, p.x, p.y, p.size * p.life);
    else if (p.shape === 'star') drawStar(ctx, p.x, p.y, p.size * p.life, 5);
    else { ctx.beginPath(); ctx.arc(p.x, p.y, Math.max(p.size * p.life, 0.5), 0, Math.PI * 2); ctx.fill(); }
  }
  ctx.globalAlpha = 1;
}

export function clearParticles() {
  while (particles.length) { const p = particles.pop(); if (pool.length < 100) pool.push(p); }
}

/** 低帧率自适应：粒子超预算时按存活时间淘汰最旧的（面试可讲解的自适应策略） */
export function adaptParticleBudget(fps) {
  if (fps >= 30) return;
  const budget = fps < 15 ? 180 : 350;
  while (particles.length > budget) {
    const p = particles.shift();
    if (pool.length < 100) pool.push(p);
  }
}
