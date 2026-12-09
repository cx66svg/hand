/**
 * GestureFX 手势识别单元测试（纯 Node 运行，无需浏览器）
 * 运行：node tests/gestures.test.mjs
 */
import { classify, handScale, pinchRatio, dist, GestureStabilizer } from '../js/gestures.js';

let pass = 0, fail = 0;
function assert(cond, msg) {
  if (cond) { pass++; console.log('  ✓', msg); }
  else { fail++; console.error('  ✗', msg); }
}
function makeHand({ extended = [true, true, true, true], thumb = true, pinch = false } = {}) {
  // 构造 21 节点：腕在原点，手指沿 y 轴；伸直时指尖更远，弯曲时指尖靠近腕
  const lm = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5, z: 0 }));
  lm[0] = { x: 0.5, y: 0.9, z: 0 };      // 腕
  lm[9] = { x: 0.5, y: 0.6, z: 0 };      // 中指根（尺度 = 0.3）
  const tips = [8, 12, 16, 20], pips = [6, 10, 14, 18];
  tips.forEach((t, i) => {
    const ext = extended[i];
    lm[t] = { x: 0.5 + i * 0.08, y: ext ? 0.1 : 0.55, z: 0 };
    lm[pips[i]] = { x: 0.5 + i * 0.08, y: 0.4, z: 0 };
  });
  lm[4] = { x: pinch ? 0.52 : (thumb ? 0.2 : 0.48), y: pinch ? 0.12 : 0.5, z: 0 };
  lm[3] = { x: 0.35, y: 0.6, z: 0 };
  lm[17] = { x: 0.85, y: 0.6, z: 0 };
  return lm;
}

console.log('== 几何函数 ==');
const lm = makeHand();
assert(Math.abs(handScale(lm) - 0.3) < 1e-6, 'handScale 计算腕到中指根距离');
assert(dist({ x: 0, y: 0 }, { x: 3, y: 4 }) === 5, 'dist 勾股定理');

console.log('== 手势分类 ==');
assert(classify(makeHand(), 0.3, false) === 'open', '四指张开 = open');
assert(classify(makeHand({ extended: [false, false, false, false] }), 0.3, false) === 'fist', '四指弯曲 = fist');
assert(classify(makeHand({ extended: [true, true, false, false] }), 0.3, false) === 'victory', '食指中指 = victory');
assert(classify(makeHand({ extended: [true, false, false, false] }), 0.3, false) === 'point', '仅食指 = point（写字手势）');
assert(classify(makeHand({ extended: [false, true, true, true] }), 0.3, true) === 'ok', '捏合+三指伸直 = ok');
assert(classify(makeHand({ extended: [true, true, true, true], pinch: true }), 0.3, true) === 'ok', '捏合+三指伸直优先判定为 ok（拍照手势）');

console.log('== 稳定器 ==');
const st = new GestureStabilizer();
const hand = { landmarks: makeHand(), handedness: 'Left' };
let events = [];
for (let i = 0; i < 8; i++) events.push(...st.update(hand, 1000 + i * 50).events);  // 350ms > 220ms 稳定窗口
assert(events.some(e => e.type === 'stable'), '连续手势触发 stable 事件');
st.reset();
assert(st.state === null, 'reset 清空状态');

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
