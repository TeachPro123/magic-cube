// cubeState.js
// =======================================================
// 这个模块负责魔方的“纯逻辑”表示与运算（不涉及渲染）。
// 我们使用 facelet（面片）表示法：6 面 × 9 = 54 个字符。
// 面的顺序约定为：U(0..8), R(9..17), F(18..26), D(27..35), L(36..44), B(45..53)
// 每个字符用其面的字母表示（'U','R','F','D','L','B'）。
// =======================================================

export class CubeState {
  constructor(facelets=null) {
    if (facelets) {
      if (typeof facelets === 'string' && facelets.length===54) this.facelets = facelets.split('');
      else if (Array.isArray(facelets) && facelets.length===54) this.facelets = facelets.slice();
      else throw new Error('facelets must be length 54');
    } else {
      // 初始为 solved（每面同色）
      const order = ['U','R','F','D','L','B'];
      this.facelets = [];
      for (let f=0; f<6; f++) for (let i=0;i<9;i++) this.facelets.push(order[f]);
    }
  }

  // 把当前状态输出为 54 字符串（常用于求解器 / 记录）
  toFaceletString() { return this.facelets.join(''); }

  // 判断是否 solved（用于 UI）
  isSolved() {
    for (let f=0; f<6; f++) {
      const ch = this.facelets[f*9];
      for (let i=1;i<9;i++) if (this.facelets[f*9 + i] !== ch) return false;
    }
    return true;
  }

  // applyMove 支持 "R", "R'", "R2" 记法（Singmaster）
  applyMove(move) {
    const base = move[0];
    let times = 1;
    if (move.length > 1) {
      if (move[1] === '2') times = 2;
      if (move[1] === "'") times = 3; // 3 * cw = ccw
    }
    for (let i=0;i<times;i++) this._applyBasic(base);
  }

  // _applyBasic: 对某个面执行一次 顺时针 90° 的置换
  _applyBasic(face) {
    if (!CubeState._adj) CubeState._initAdj();
    const old = this.facelets.slice();

    // 旋转面自身 3x3：perm 为 3x3 顺时针重排的索引
    const fstart = CubeState._faceIdx[face] * 9;
    const perm = [6,3,0,7,4,1,8,5,2];
    for (let i=0;i<9;i++) this.facelets[fstart + i] = old[fstart + perm[i]];

    // 邻接的 12 个面片条带按顺序循环移动
    const strip = CubeState._adj[face];
    for (let i=0;i<12;i++) {
      this.facelets[ strip[(i+3)%12] ] = old[ strip[i] ];
    }
  }

  // 初始化邻接表（只需一次）
  static _initAdj() {
    CubeState._faceIdx = { U:0, R:1, F:2, D:3, L:4, B:5 };
    const idx = (face, i) => CubeState._faceIdx[face] * 9 + i;
    CubeState._adj = {
      U: [ idx('B',2),idx('B',1),idx('B',0), idx('R',2),idx('R',1),idx('R',0), idx('F',2),idx('F',1),idx('F',0), idx('L',2),idx('L',1),idx('L',0) ],
      D: [ idx('F',6),idx('F',7),idx('F',8), idx('R',6),idx('R',7),idx('R',8), idx('B',6),idx('B',7),idx('B',8), idx('L',6),idx('L',7),idx('L',8) ],
      F: [ idx('U',6),idx('U',7),idx('U',8), idx('R',0),idx('R',3),idx('R',6), idx('D',2),idx('D',1),idx('D',0), idx('L',8),idx('L',5),idx('L',2) ],
      B: [ idx('U',2),idx('U',1),idx('U',0), idx('L',0),idx('L',3),idx('L',6), idx('D',6),idx('D',7),idx('D',8), idx('R',8),idx('R',5),idx('R',2) ],
      R: [ idx('U',8),idx('U',5),idx('U',2), idx('B',0),idx('B',3),idx('B',6), idx('D',8),idx('D',5),idx('D',2), idx('F',8),idx('F',5),idx('F',2) ],
      L: [ idx('U',0),idx('U',3),idx('U',6), idx('F',0),idx('F',3),idx('F',6), idx('D',0),idx('D',3),idx('D',6), idx('B',8),idx('B',5),idx('B',2) ]
    };
  }
}
