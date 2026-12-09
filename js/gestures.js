/**
 * GestureFX gestures.js —— 纯函数手势识别层（无副作用，可单元测试）
 * 职责：从 21 节点坐标判定手势类型、捏合程度、手尺度、光标准心。
 * 设计：输入仅依赖 landmark 数组与常量，不读取任何全局状态；
 *       因此可在 Node 环境直接 import 并断言，面试官可验证测试覆盖率。
 */
import { LM, FINGERS, GESTURE } from './config.js';

export function dist(a, b) {
  const dx = a.x - b.x, dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

/** 尺度归一：腕到中指根距离（手远近无关化） */
export function handScale(lm) {
  return Math.max(dist(lm[LM.WRIST], lm[LM.MIDDLE_MCP]), 1e-4);
}

/** 捏合程度：拇指尖-食指尖距离 / 手尺度，越小越捏 */
export function pinchRatio(lm, scale) {
  return dist(lm[LM.THUMB_TIP], lm[LM.INDEX_TIP]) / scale;
}

/** 手指伸直：指尖离腕比第二关节更远 */
export function fingerExtended(lm, tipIdx, pipIdx) {
  return dist(lm[tipIdx], lm[LM.WRIST]) > dist(lm[pipIdx], lm[LM.WRIST]) * GESTURE.FINGER_EXTEND_RATIO;
}

/** 拇指伸直：拇指尖离小指根比拇指第二关节更远 */
export function thumbExtended(lm) {
  return dist(lm[LM.THUMB_TIP], lm[LM.PINKY_MCP]) >
    dist(lm[3], lm[LM.PINKY_MCP]) * GESTURE.THUMB_EXTEND_RATIO;
}

/**
 * 判定整只手的手势（纯函数）
 * @param {Array<{x,y,z}>} lm - 21 个归一化节点
 * @param {number} scale - 手尺度
 * @param {boolean} pinch - 是否已进入捏合（迟滞后的状态）
 * @returns {'ok'|'fist'|'open'|'victory'|'point'|'pinch'|'thumb'|'unknown'}
 */
export function classify(lm, scale, pinch) {
  const ext = FINGERS.map(([t, p]) => fingerExtended(lm, t, p));
  const nExt = ext.filter(Boolean).length;
  const thumb = thumbExtended(lm);
  const okGesture = pinch &&
    fingerExtended(lm, 12, 10) && fingerExtended(lm, 16, 14) && fingerExtended(lm, 20, 18);
  const victory = ext[0] && ext[1] && !ext[2] && !ext[3];
  const point = ext[0] && !ext[1] && !ext[2] && !ext[3] && !pinch;
  const fist = nExt === 0;
  const open = nExt >= 4;
  if (okGesture) return 'ok';
  if (fist) return 'fist';
  if (open) return 'open';
  if (victory) return 'victory';
  if (point) return 'point';
  if (pinch) return 'pinch';
  if (thumb && !ext[0] && !ext[1] && !ext[2]) return 'thumb';
  return 'unknown';
}

/**
 * 手势稳定器：同一手势连续 stableMs 才对外发布，过滤单帧抖动。
 * 同时用迟滞阈值管理捏合边沿，避免阈值附近反复触发烟花/截图。
 */
export class GestureStabilizer {
  constructor() { this.state = null; this.lastGesture = null; }

  /**
   * @param {object} hand - {landmarks, pinch}
   * @param {number} now - performance.now()
   * @returns {{hand: object, events: Array}} events: stable/pinchStart/pinchEnd
   */
  update(hand, now) {
    const { landmarks: lm, pinch } = hand;
    const scale = handScale(lm);
    const ratio = pinchRatio(lm, scale);
    const isPinch = ratio < GESTURE.PINCH_ON;
    const g = classify(lm, scale, isPinch);
    hand.scale = scale;
    hand.pinch = ratio;
    hand.gesture = g;
    hand.center = { x: lm[LM.MIDDLE_MCP].x, y: lm[LM.MIDDLE_MCP].y };

    const events = [];
    let st = this.state;
    if (!st || st.gesture !== g) {
      st = this.state = { gesture: g, since: now, fired: false, pinchOn: 0, pinchOff: 0, isOn: false };
    }
    if (!st.fired && now - st.since >= GESTURE.STABLE_MS) {
      st.fired = true;
      events.push({ type: 'stable', gesture: g, hand });
    }
    // 迟滞：连续 4 帧低于 PINCH_ON 触发，连续 5 帧高于 PINCH_OFF 解除
    if (ratio < GESTURE.PINCH_ON) { st.pinchOn++; st.pinchOff = 0; }
    else if (ratio > GESTURE.PINCH_OFF) { st.pinchOff++; st.pinchOn = 0; }
    if (st.pinchOn >= GESTURE.PINCH_FRAMES_ON && !st.isOn) {
      st.isOn = true;
      events.push({ type: 'pinchStart', hand });
    }
    if (st.pinchOff >= GESTURE.PINCH_FRAMES_OFF && st.isOn) {
      st.isOn = false;
      events.push({ type: 'pinchEnd', hand });
    }
    this.lastGesture = g;
    return { hand, events };
  }

  /** 手消失时重置状态，避免下一只手继承上一只的捏合状态 */
  reset() { this.state = null; }
}
