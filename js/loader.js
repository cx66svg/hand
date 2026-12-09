/**
 * GestureFX loader.js —— 模型资源加载器
 * 职责：带进度、缓存、断线重试、完整性校验的模型文件加载；GPU 自愈降级。
 * 设计：纯异步模块，不依赖渲染状态；依赖通过参数注入。
 */
import { FilesetResolver, HandLandmarker, FaceLandmarker } from '../vendor/vision_bundle.js';
import { LOADER, ENV } from './config.js';

/**
 * 带进度与 Cache API 缓存的资源加载。
 * - cache:'no-store' 绕过浏览器 HTTP 缓存，避免坏缓存/206 部分响应
 * - 看门狗：45 秒无字节进展判定断线，最多重试 6 次
 * - 完整性校验：字节数与 content-length 不符不落缓存
 * @param {string} url 资源路径
 * @param {string} label 中文标签（进度文案）
 * @param {(msg:string)=>void} onProgress 进度回调
 */
export async function loadAssetWithCache(url, label, onProgress) {
  let cache = null;
  try { cache = await caches.open(LOADER.CACHE_NAME); } catch (e) { /* 非安全上下文忽略 */ }
  if (cache) {
    try {
      const hit = await cache.match(url);
      if (hit) return URL.createObjectURL(await hit.blob());
    } catch (e) { /* 缓存损坏则重新下载 */ }
  }
  for (let attempt = 1; attempt <= LOADER.MAX_ATTEMPTS; attempt++) {
    const ctrl = new AbortController();
    let lastReceived = 0, lastProgressT = performance.now();
    const watchdog = setInterval(() => {
      if (performance.now() - lastProgressT > LOADER.STALL_TIMEOUT_MS) ctrl.abort();
    }, 2000);
    try {
      const resp = await fetch(url, { cache: 'no-store', signal: ctrl.signal });
      if (!resp.ok) throw new Error(`${label} 下载失败 HTTP ${resp.status}`);
      const total = +(resp.headers.get('content-length') || 0);
      const reader = resp.body.getReader();
      const chunks = [];
      let received = 0, lastUI = 0, winStart = performance.now(), winBytes = 0, speed = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.length;
        const now = performance.now();
        if (received > lastReceived) {
          winBytes += received - lastReceived;
          lastReceived = received;
          lastProgressT = now;
        }
        if (now - lastUI > 400) {
          lastUI = now;
          const elapsed = (now - winStart) / 1000;
          if (elapsed > 1.5) { speed = Math.round(winBytes / elapsed / 1024); winStart = now; winBytes = 0; }
          const mb = (received / 1048576).toFixed(1);
          const tot = total ? ` / ${(total / 1048576).toFixed(1)}` : '';
          onProgress?.(`正在下载${label} ${mb}${tot} MB${speed ? ` ${speed}KB/s` : ''}${attempt > 1 ? `（重试${attempt}）` : ''}`);
        }
      }
      if (!received) throw new Error(`${label} 空响应`);
      if (total && received !== total) throw new Error(`${label} 下载不完整 ${received}/${total}`);
      const mime = url.endsWith('.wasm') ? 'application/wasm' : 'application/octet-stream';
      const blob = new Blob(chunks, { type: mime });  // wasm 需正确 MIME 才能流式编译
      if (cache) { try { await cache.put(url, new Response(blob)); } catch (e) {} }
      return URL.createObjectURL(blob);
    } catch (e) {
      if (attempt === LOADER.MAX_ATTEMPTS) throw e;
      onProgress?.(`${label} 网络中断，自动重试 ${attempt}/${LOADER.MAX_ATTEMPTS - 1}…`);
      await new Promise(r => setTimeout(r, LOADER.RETRY_DELAY_MS));
    } finally {
      clearInterval(watchdog);
    }
  }
}

/**
 * 创建手部与面部识别器（全部模型首屏一次加载完成）。
 * @returns {{hand: HandLandmarker|null, face: FaceLandmarker|null, fileset: object, handUrl: string, delegate: string}}
 */
export async function createLandmarkers(onProgress) {
  const fileset = await FilesetResolver.forVisionTasks('./vendor/wasm');
  fileset.wasmLoaderPath = await loadAssetWithCache(fileset.wasmLoaderPath, '识别引擎程序', onProgress);
  fileset.wasmBinaryPath = await loadAssetWithCache(fileset.wasmBinaryPath, '识别引擎数据', onProgress);
  const handUrl = await loadAssetWithCache('./vendor/hand_landmarker.task', '手势模型', onProgress);
  const faceUrl = await loadAssetWithCache('./vendor/face_landmarker.task', '人脸模型', onProgress);

  const options = (taskUrl, delegate) => ({
    baseOptions: { modelAssetPath: taskUrl, delegate },
    runningMode: 'VIDEO',
    numHands: 2,
    numFaces: 1,
  });

  let hand = null, delegate = ENV.delegate;
  try {
    hand = await HandLandmarker.createFromOptions(fileset, options(handUrl, delegate));
  } catch (e) {
    delegate = 'CPU';  // GPU 创建失败自动降级，复用已缓存的模型 blob
    hand = await HandLandmarker.createFromOptions(fileset, options(handUrl, delegate));
  }
  let face = null;
  try {
    face = await FaceLandmarker.createFromOptions(fileset, options(faceUrl, delegate));
  } catch (e) {
    console.error('face model init failed:', e);
  }
  return { hand, face, fileset, handUrl, delegate };
}

/** 运行中异常时用同一份缓存模型重建 CPU 识别器（避免重新下载） */
export async function rebuildCPU(fileset, handUrl) {
  const options = {
    baseOptions: { modelAssetPath: handUrl, delegate: 'CPU' },
    runningMode: 'VIDEO',
    numHands: 2,
  };
  return HandLandmarker.createFromOptions(fileset, options);
}
