// main.js
// =======================================================
// 主入口：把渲染（Three.js）与逻辑（cubeState.js）粘合起来
// 功能：
//  - 渲染实心 core + 54 个贴纸（保证任何角度看都能见色）
//  - 平滑动画（按层旋转）并在动画结束后更新逻辑状态
//  - 历史记录（用于自动复原 / 撤销）
//  - 前端求解器动态检测与调用（若可用）；若不可用则复制 facelet 到剪贴板（降级）
// =======================================================

import { CubeState } from './cubeState.js';

// ------------------------ DOM ------------------------
const canvasContainer = document.getElementById('canvas');
const scrambleBtn = document.getElementById('scrambleBtn');
const solveBtn = document.getElementById('solveBtn');
const undoBtn = document.getElementById('undoBtn');
const resetBtn = document.getElementById('resetBtn');
const copyFaceletBtn = document.getElementById('copyFaceletBtn');
const movesInput = document.getElementById('movesInput');
const applyMovesBtn = document.getElementById('applyMovesBtn');
const info = document.getElementById('info');
const solverStatus = document.getElementById('solverStatus');

// ------------------------ Three.js 初始化 ------------------------
// Scene / Camera / Renderer / Controls（标准三维渲染链路）
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, window.innerWidth/window.innerHeight, 0.1, 1000);
// camera 放在远处，保证能看到整个魔方（6,6,9 是一个常用的观察点）
camera.position.set(6,6,9);

// 渲染器：antialias 平滑边缘，pixel ratio 避免高 DPI 模糊
const renderer = new THREE.WebGLRenderer({antialias:true});
renderer.setPixelRatio(window.devicePixelRatio || 1);
renderer.setSize(window.innerWidth, window.innerHeight);

// 一定要把 renderer.domElement append 到 DOM 才能看到画面。
// 如果 #canvas 找不到，我们 fallback 到 document.body（并在控制台输出警告）
try {
  if (canvasContainer) canvasContainer.appendChild(renderer.domElement);
  else {
    console.warn('#canvas 容器未找到，fallback append 到 document.body');
    document.body.appendChild(renderer.domElement);
  }
} catch (e) {
  console.error('将 renderer.domElement append 到 DOM 时出错：', e);
  document.body.appendChild(renderer.domElement);
}

// Controls
const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

// Lighting：虽然贴纸用 MeshBasicMaterial（不受光照影响），但 core 使用标准材质需要光照
scene.add(new THREE.AmbientLight(0xffffff, 0.9));
const dir = new THREE.DirectionalLight(0xffffff, 0.3);
dir.position.set(5,10,7);
scene.add(dir);

// ------------------------ 可视化常数（易解释） ------------------------
const coreSize = 2.9;   // 实心 core 的边长（视觉）
const gap = 0.02;       // 贴纸离 core 的微小偏移（避免 z-fighting）
const unit = coreSize / 3; // 每个小格子的边长
const stickerPlaneGeom = new THREE.PlaneGeometry(unit * 0.92, unit * 0.92);

// 颜色映射表（面字母 -> 颜色十六进制），常见魔方色
const colorMapHex = { U: 0xffffff, R: 0xff0000, F: 0x00aa00, D: 0xffff00, L: 0x0000ff, B: 0xff8c00 };

// ------------------------ core（实心） ------------------------
const coreGeo = new THREE.BoxGeometry(coreSize, coreSize, coreSize);
const coreMat = new THREE.MeshStandardMaterial({ color:0x111111, metalness:0.2, roughness:0.8 });
const core = new THREE.Mesh(coreGeo, coreMat);
scene.add(core);

// ------------------------ 创建 54 个贴纸（stickerMeshes） ------------------------
// 设计原则：贴纸是 plane（轻量），使用 MeshBasicMaterial（不受光照），并设置 DoubleSide。
// 每个贴纸保存 basePosition/baseRotation，用于动画后精确复位（避免浮点累积误差）
const faces = ['U','R','F','D','L','B'];
const stickerMeshes = [];
for (let fi=0; fi<faces.length; fi++){
  const face = faces[fi];
  for (let row=0; row<3; row++){
    for (let col=0; col<3; col++){
      const x = (-1 + col) * unit;
      const y = (1 - row) * unit;
      let pos = new THREE.Vector3();
      let rot = new THREE.Euler();

      // 下面的位置/旋转需要和 cubeState 的 54 面片索引严格一致
      if (face === 'U') { pos.set(x, coreSize/2 + gap, y); rot.set(-Math.PI/2, 0, 0); }
      else if (face === 'D') { pos.set(x, -coreSize/2 - gap, -y); rot.set(Math.PI/2, 0, 0); }
      else if (face === 'F') { pos.set(x, y, coreSize/2 + gap); rot.set(0, 0, 0); }
      else if (face === 'B') { pos.set(-x, y, -coreSize/2 - gap); rot.set(0, Math.PI, 0); }
      else if (face === 'R') { pos.set(coreSize/2 + gap, y, -x); rot.set(0, Math.PI/2, 0); }
      else if (face === 'L') { pos.set(-coreSize/2 - gap, y, x); rot.set(0, -Math.PI/2, 0); }

      // 关键：MeshBasicMaterial 保证无论灯光如何，贴纸颜色都可见
      const mat = new THREE.MeshBasicMaterial({ color:0x000000, side: THREE.DoubleSide });
      const plane = new THREE.Mesh(stickerPlaneGeom, mat);
      plane.position.copy(pos);
      plane.rotation.copy(rot);
      plane.userData = { basePosition: pos.clone(), baseRotation: rot.clone(), face: face };
      stickerMeshes.push(plane);
      scene.add(plane);
    }
  }
}

// ------------------------ 逻辑状态（CubeState） ------------------------
const cubeState = new CubeState();
const initialFacelet = cubeState.toFaceletString(); // 页面初始快照（用于重置）
const moveHistory = []; // 记录用户执行过的所有 token（用于撤销回放）

// 把逻辑颜色映射到贴纸（视觉）上：这是逻辑->视觉的唯一入口，清晰便于讲解
function paintFromState(){
  const f = cubeState.facelets;
  for (let i=0;i<54;i++){
    const letter = f[i];
    stickerMeshes[i].material.color.setHex(colorMapHex[letter] || 0x111111);
  }
}
paintFromState(); // 初次渲染

// ------------------------ helper：计算某面受影响贴纸索引（9 + 12 = 21） ------------------------
function ensureAdjInit(){ if (!CubeState._adj) CubeState._initAdj(); }
function indicesForFace(face){
  ensureAdjInit();
  const faceIdx = CubeState._faceIdx[face];
  const faceStart = faceIdx * 9;
  const faceIndices = Array.from({length:9}, (_,k) => faceStart + k);
  const adj = CubeState._adj[face]; // 12 邻接索引
  const full = faceIndices.concat(adj);
  return Array.from(new Set(full));
}

// ------------------------ 动画核心（可视化旋转并在结束后更新逻辑） ------------------------
let busy = false; // 全局锁，动画期间禁止重复触发

async function animateMoveToken(moveToken, duration=260){
  const base = moveToken[0];
  let times = 1;
  if (moveToken.length>1){
    if (moveToken[1] === '2') times = 2;
    if (moveToken[1] === "'") times = 3;
  }

  for (let t=0; t<times; t++){
    const inds = indicesForFace(base);
    const temp = new THREE.Group();
    scene.add(temp);

    // attach：把贴纸 reparent 到 temp（保持 world transform）以便整体旋转
    inds.forEach(i => {
      // three.js 的 Object3D.attach 在多数版本可用；这里安全地使用 attach，如果不存在则 fallback
      if (typeof temp.attach === 'function') temp.attach(stickerMeshes[i]);
      else {
        // fallback：手动计算 world pos 并 reparent（较罕见）
        const worldPos = new THREE.Vector3();
        stickerMeshes[i].getWorldPosition(worldPos);
        temp.add(stickerMeshes[i]);
        stickerMeshes[i].position.copy(temp.worldToLocal(worldPos));
      }
    });

    let axis = new THREE.Vector3();
    if (base==='U' || base==='D') axis.set(0,1,0);
    else if (base==='R' || base==='L') axis.set(1,0,0);
    else if (base==='F' || base==='B') axis.set(0,0,1);

    const angle = -Math.PI/2; // 与 cubeState 的顺时针置换保持一致（若你想改方向可修改这里）

    // 平滑增量旋转
    await new Promise(resolve => {
      const start = performance.now();
      temp.userData.prevU = 0;
      function step(now){
        const u = Math.min(1, (now - start) / duration);
        const delta = u - temp.userData.prevU;
        temp.userData.prevU = u;
        temp.rotateOnWorldAxis(axis, angle * delta);
        if (u < 1) requestAnimationFrame(step);
        else { delete temp.userData.prevU; resolve(); }
      }
      requestAnimationFrame(step);
    });

    // 动画完成：把贴纸 reset 回 base transform（这一步非常关键）
    const moved = temp.children.slice();
    for (const m of moved){
      m.position.copy(m.userData.basePosition);
      m.rotation.copy(m.userData.baseRotation);
      scene.add(m);
    }
    if (temp.parent) temp.parent.remove(temp);

    // 更新逻辑并重绘（逻辑 -> 视觉）
    cubeState.applyMove(base);
    paintFromState();
  }
}

// ------------------------ 解析 / 逆运算工具 ------------------------
function parseMoves(str){
  if (!str) return [];
  const t = str.toUpperCase().replace(/\s+/g,'');
  const tokens = t.match(/([URFDLB][2']?)/g);
  return tokens || [];
}
function invertMove(token){
  if (!token) return token;
  if (token.length === 1) return token + "'";
  if (token[1] === "'") return token[0];
  return token;
}

// applySequence：串行执行一串 token（record 控制是否加入历史）
async function applySequence(str, { record = true } = {}) {
  if (busy) return;
  const tokens = parseMoves(str);
  if (tokens.length === 0) { info.textContent = '无有效招式'; return; }
  busy = true;
  setUIEnabled(false);
  info.textContent = '执行中...';
  for (let i=0;i<tokens.length;i++){
    const token = tokens[i];
    await animateMoveToken(token, 220);
    if (record) moveHistory.push(token);
  }
  info.textContent = '就绪';
  setUIEnabled(true);
  busy = false;
}

// ------------------------ UI 事件绑定 ------------------------
scrambleBtn.addEventListener('click', async () => {
  const facesList = ['U','R','F','D','L','B'];
  const suff = ['','\'','2'];
  const seq = [];
  for (let i=0;i<20;i++) seq.push(facesList[Math.floor(Math.random()*6)] + suff[Math.floor(Math.random()*3)]);
  const s = seq.join(' ');
  movesInput.value = s;
  await applySequence(s, { record: true });
});

applyMovesBtn.addEventListener('click', async () => {
  const s = movesInput.value || '';
  await applySequence(s, { record: true });
});

async function copyFaceletToClipboard(msg=true){
  const fs = cubeState.toFaceletString();
  try {
    await navigator.clipboard.writeText(fs);
    if (msg) info.textContent = 'facelet 已复制到剪贴板（54 字符）';
  } catch (e) {
    console.warn('复制失败', e);
    info.textContent = '复制失败（查看控制台）';
    console.log('facelet:', fs);
  }
}
copyFaceletBtn.addEventListener('click', async () => { await copyFaceletToClipboard(true); });

undoBtn.addEventListener('click', async () => {
  if (busy) return;
  if (moveHistory.length === 0) { info.textContent = '没有历史动作需要撤销'; return; }
  const undoTokens = [];
  for (let i = moveHistory.length - 1; i >= 0; i--) undoTokens.push(invertMove(moveHistory[i]));
  info.textContent = '开始自动复原（撤销历史）';
  await applySequence(undoTokens.join(' '), { record: false });
  moveHistory.length = 0;
  info.textContent = '已复原到页面初始状态';
});

resetBtn.addEventListener('click', () => {
  if (busy) return;
  cubeState.facelets = initialFacelet.split('');
  paintFromState();
  moveHistory.length = 0;
  info.textContent = '已强制重置到页面初始状态（无动画）';
});

// ------------------------ 求解器动态检测与调用（工程化） ------------------------
// 说明：我们先检测全局环境是否已有求解库（例如 local-solver.js 在 index.html 之前引入），
// 若没有则按候选 CDN 顺序尝试加载；若加载成功并检测到可用 API 则调用求解器。
// 若完全失败，则复制 facelet 到剪贴板（降级）。
const CANDIDATE_SOLVER_URLS = [
  'https://unpkg.com/cubejs/lib/cube.min.js',
  'https://cdn.jsdelivr.net/gh/ldez/cubejs@master/lib/cube.min.js',
  'https://cdn.jsdelivr.net/npm/cubejs@0.2.8/lib/cube.min.js',
  'https://cdn.jsdelivr.net/npm/cube-solver@2.4.1/dist/cube-solver.min.js'
];

function loadScript(url, timeoutMs=8000) {
  return new Promise((resolve, reject) => {
    try {
      const s = document.createElement('script');
      s.src = url;
      s.async = true;
      let done = false;
      s.onload = () => { if (!done) { done = true; resolve({url, ok:true}); } };
      s.onerror = (e) => { if (!done) { done = true; reject({url, ok:false, error:e}); } };
      document.head.appendChild(s);
      setTimeout(()=> { if (!done) { done = true; reject({url, ok:false, error:'timeout'}); } }, timeoutMs);
    } catch (e) { reject({url, ok:false, error:e}); }
  });
}

function detectSolverWrapper(){
  const variants = [];

  // variant A: Cube.fromString(facelet).solve(maxDepth)
  if (window.Cube && typeof window.Cube.fromString === 'function') {
    variants.push({
      name: 'Cube.fromString().solve',
      fn: async (facelet, maxDepth=21) => {
        try {
          const obj = window.Cube.fromString(facelet);
          if (obj && typeof obj.solve === 'function') {
            const res = obj.solve(maxDepth);
            return typeof res === 'string' ? res : (Array.isArray(res) ? res.join(' ') : null);
          }
        } catch(e) { console.warn('variant A err', e); }
        return null;
      }
    });
  }

  // variant B: Cube.solve(facelet, maxDepth)
  if (window.Cube && typeof window.Cube.solve === 'function') {
    variants.push({
      name: 'Cube.solve(facelet,maxDepth)',
      fn: async (facelet, maxDepth=21) => {
        try { const res = window.Cube.solve(facelet, maxDepth); return typeof res === 'string' ? res : (Array.isArray(res) ? res.join(' ') : null); } catch(e){ console.warn('variant B err', e); return null; }
      }
    });
  }

  // variant C: window.cubeSolver.solve / window.solveCube
  if (window.cubeSolver && typeof window.cubeSolver.solve === 'function') {
    variants.push({
      name: 'window.cubeSolver.solve',
      fn: async (facelet, maxDepth=21) => {
        try { const res = window.cubeSolver.solve(facelet); return typeof res === 'string' ? res : (Array.isArray(res) ? res.join(' ') : null); } catch(e){ console.warn('variant cubeSolver err', e); return null; }
      }
    });
  }
  if (typeof window.solveCube === 'function') {
    variants.push({
      name: 'window.solveCube',
      fn: async (facelet, maxDepth=21) => {
        try { const res = window.solveCube(facelet); return typeof res === 'string' ? res : (Array.isArray(res) ? res.join(' ') : null); } catch(e){ console.warn('variant solveCube err', e); return null; }
      }
    });
  }

  if (variants.length === 0) return { available:false, info:'未检测到前端求解接口', solve: async ()=>null };
  return {
    available: true,
    info: '检测到求解器接口（' + variants.map(v=>v.name).join(', ') + ')',
    solve: async (facelet, maxDepth=21) => {
      for (const v of variants) {
        try {
          const res = await v.fn(facelet, maxDepth);
          if (res && typeof res === 'string' && res.trim().length>0) {
            console.info('使用变体', v.name, '得到解：', res);
            return res;
          }
        } catch (e) { console.warn('变体执行失败', v.name, e); }
      }
      return null;
    }
  };
}

async function tryLoadSolversSequentially(){
  if (window.Cube || window.cubeSolver || window.solveCube) return {loadedUrl:null, detected: !!(window.Cube||window.cubeSolver||window.solveCube), info:'本地已存在求解器'};
  for (const url of CANDIDATE_SOLVER_URLS){
    try {
      info.textContent = `尝试加载求解器：${url}`;
      await loadScript(url, 8000);
      await new Promise(r=>setTimeout(r,200));
      const det = detectSolverWrapper();
      if (det.available) return {loadedUrl:url, detected:true, info:'加载并检测到求解器'};
    } catch (e) {
      console.warn('加载失败：', url, e);
    }
  }
  return {loadedUrl:null, detected:false, info:'未能加载前端求解器'};
}

// 初始检测并更新 UI
let solverWrapper = detectSolverWrapper();
solverStatus.textContent = solverWrapper.info;
solverStatus.style.color = solverWrapper.available ? '#0a7d0a' : '#d04b4b';

solveBtn.addEventListener('click', async () => {
  if (busy) return;
  solverWrapper = detectSolverWrapper();
  if (!solverWrapper.available) {
    const loadRes = await tryLoadSolversSequentially();
    solverWrapper = detectSolverWrapper();
    solverStatus.textContent = loadRes.detected ? '已加载前端求解库' : '未检测到前端求解库';
    solverStatus.style.color = loadRes.detected ? '#0a7d0a' : '#d04b4b';
  }

  if (solverWrapper.available) {
    info.textContent = '调用前端求解器中……（可能需要短暂等待）';
    try {
      const facelet = cubeState.toFaceletString();
      const solution = await solverWrapper.solve(facelet, 21);
      if (!solution || solution.trim().length===0) {
        info.textContent = '前端求解器未返回解，facelet 已复制到剪贴板';
        await copyFaceletToClipboard(false);
        return;
      }
      info.textContent = '已获得步法，开始回放（回放不记录历史）';
      await applySequence(solution, { record: false });
      info.textContent = '回放完成';
    } catch (e) {
      console.error('调用求解器异常', e);
      info.textContent = '调用求解器出错，facelet 已复制到剪贴板';
      await copyFaceletToClipboard(false);
    }
  } else {
    await copyFaceletToClipboard(true);
    info.textContent = '未检测到前端求解器；facelet 已复制到剪贴板';
  }
});

// ------------------------ UI 锁定 ------------------------
function setUIEnabled(enabled) {
  scrambleBtn.disabled = !enabled;
  solveBtn.disabled = !enabled;
  undoBtn.disabled = !enabled;
  resetBtn.disabled = !enabled;
  applyMovesBtn.disabled = !enabled;
  copyFaceletBtn.disabled = !enabled;
  movesInput.disabled = !enabled;
  if (!enabled) info.textContent = '动画进行中，请稍候...';
}

// ------------------------ 渲染循环 & 窗口尺寸 ------------------------
function renderLoop(){ requestAnimationFrame(renderLoop); controls.update(); renderer.render(scene, camera); }
renderLoop();
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth/window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ------------------------ 调试句柄（课堂用） ------------------------
window._cubeState = cubeState;
window._stickerMeshes = stickerMeshes;
window._paintFromState = paintFromState;
window._moveHistory = moveHistory;
window._tryLoadSolversSequentially = tryLoadSolversSequentially;
window._detectSolverWrapper = detectSolverWrapper;
