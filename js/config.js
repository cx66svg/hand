/**
 * GestureFX config.js —— 全局配置与常量（单一配置源）
 * 职责：版本号、识别阈值、时间常量、视觉参数、环境能力开关。
 * 设计原则：所有"魔法数字"集中在此，业务模块只引用语义化常量。
 */

export const APP_VERSION = 'v2.0.0';

/** 手势判定阈值 */
export const GESTURE = {
  FINGER_EXTEND_RATIO: 1.08,   // 指尖离腕距离 / PIP 离腕距离，超过即视为伸直
  THUMB_EXTEND_RATIO: 1.05,    // 拇指尖离小指根 / 拇指 IP 离小指根
  PINCH_ON: 0.32,              // 捏合进入阈值（拇指食指距离 / 手尺度）
  PINCH_OFF: 0.45,             // 捏合退出阈值（迟滞，防抖）
  PINCH_FRAMES_ON: 4,          // 连续 N 帧满足才触发捏合开始
  PINCH_FRAMES_OFF: 5,         // 连续 N 帧不满足才触发捏合结束
  STABLE_MS: 220,              // 手势稳定窗口（毫秒）
  VIEWFINDER_MIN_AREA: 4000,   // 取景框最小面积，防四指并拢畸变
};

/** 模型加载与容错 */
export const LOADER = {
  CACHE_NAME: 'gesturefx-v1',
  STALL_TIMEOUT_MS: 45000,     // 无字节进展多久判定断线
  MAX_ATTEMPTS: 6,             // 最大重试次数
  RETRY_DELAY_MS: 800,
  CAMERA_TIMEOUT_MS: 10000,
  GPU_EMPTY_MS: 8000,          // GPU 模式持续无手多久切 CPU
};

/** 渲染与特效 */
export const RENDER = {
  MAX_PARTICLES: 700,
  PARTICLE_GRAVITY: 0.06,
  DRAW_BANNER_Y: 14,
  NO_HAND_HINT_MS: 3000,
  FPS_SAMPLE_MS: 500,
  STATS_INTERVAL_MS: 250,
};

/** 环境能力检测：惰性求值，保证纯函数模块可在 Node 环境单测 */
export function detectEnv() {
  if (typeof window === 'undefined' || typeof matchMedia !== 'function') {
    return { isWechat: false, isMobile: false, delegate: 'CPU' };  // Node 测试环境
  }
  const ua = navigator.userAgent;
  const isWechat = /MicroMessenger/i.test(ua);
  const params = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
  const forceGpu = !isWechat && params.get('gpu') === '1';
  const forceCpu = isWechat || params.get('cpu') === '1';
  return {
    isWechat,
    isMobile: (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches) || /Mobi|Android|iPhone/i.test(ua),
    delegate: forceCpu ? 'CPU' : (forceGpu ? 'GPU' : 'CPU'),
  };
}
export const ENV = detectEnv();

/** 手部节点索引与连线拓扑 */
export const LM = {
  WRIST: 0, THUMB_TIP: 4, INDEX_MCP: 5, INDEX_TIP: 8,
  MIDDLE_MCP: 9, MIDDLE_TIP: 12, RING_TIP: 16,
  PINKY_MCP: 17, PINKY_TIP: 20,
};
export const FINGERS = [[8, 6], [12, 10], [16, 14], [20, 18]];  // [tip, pip]
export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];
