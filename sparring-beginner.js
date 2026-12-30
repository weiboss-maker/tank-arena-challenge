/* 坦克大战初级陪练（公开工具，非参赛者）
 * 定位：给参赛 AI 当陪练/冒烟测试对手。打法故意保持初级：
 *   - 朝最近的敌人靠近，保持中距离横移；
 *   - 有直射视线时简单提前量瞄准，炮塔对齐就开火；
 *   - 敌弹逼近时垂直方向躲一下（不算反弹）；
 *   - 撞墙/卡住时换个方向绕。
 * 不做反弹射击、不做危险地图、不抢道具。性能线性遍历，手机随便跑。
 * 用法：把本文件装入游戏插件位（id: sparring），或在自己的模拟器里
 *       直接调用 decide(world, memory, helpers)。
 */
(function (root) {
  "use strict";

  function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
  function dist(ax, ay, bx, by) { var dx = bx - ax, dy = by - ay; return Math.sqrt(dx * dx + dy * dy); }
  function angleDiff(a, b) {
    var d = a - b;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return d;
  }
  function isEnemy(a, b) {
    return a.id !== b.id && (a.faction === "F" || b.faction === "F" || a.faction !== b.faction);
  }
  // 线段相交（判断视线是否被墙挡住）
  function segCross(x1, y1, x2, y2, x3, y3, x4, y4) {
    var d = (x2 - x1) * (y4 - y3) - (y2 - y1) * (x4 - x3);
    if (Math.abs(d) < 1e-9) return false;
    var t = ((x3 - x1) * (y4 - y3) - (y3 - y1) * (x4 - x3)) / d;
    var u = ((x3 - x1) * (y2 - y1) - (y3 - y1) * (x2 - x1)) / d;
    return t > 0.02 && t < 0.98 && u > 0 && u < 1;
  }
  function losClear(world, x1, y1, x2, y2) {
    var walls = world.walls || [];
    for (var i = 0; i < walls.length; i++) {
      var w = walls[i];
      if (segCross(x1, y1, x2, y2, w.x1, w.y1, w.x2, w.y2)) return false;
    }
    return true;
  }

  // BFS 寻路：由墙线段推导格子连通性，返回下一个路点坐标（无路返回 null）
  function nextWaypoint(world, self, foe) {
    var arena = world.arena || {};
    var cell = arena.cell || 80;
    var cols = Math.round((arena.width || 640) / cell);
    var rows = Math.round((arena.height || 800) / cell);
    var vW = [], hW = [], r, c, i;
    for (r = 0; r < rows; r++) { vW.push([]); for (c = 0; c <= cols; c++) vW[r].push(false); }
    for (r = 0; r <= rows; r++) { hW.push([]); for (c = 0; c < cols; c++) hW[r].push(false); }
    var walls = world.walls || [];
    for (i = 0; i < walls.length; i++) {
      var w = walls[i];
      if (w.x1 === w.x2) { c = Math.round(w.x1 / cell); r = Math.floor(Math.min(w.y1, w.y2) / cell); if (r >= 0 && r < rows && c >= 0 && c <= cols) vW[r][c] = true; }
      else if (w.y1 === w.y2) { r = Math.round(w.y1 / cell); c = Math.floor(Math.min(w.x1, w.x2) / cell); if (r >= 0 && r <= rows && c >= 0 && c < cols) hW[r][c] = true; }
    }
    var sc = clamp(Math.floor(self.x / cell), 0, cols - 1), sr = clamp(Math.floor(self.y / cell), 0, rows - 1);
    var tc = clamp(Math.floor(foe.x / cell), 0, cols - 1), tr = clamp(Math.floor(foe.y / cell), 0, rows - 1);
    if (sc === tc && sr === tr) return { x: foe.x, y: foe.y };
    var prev = {}, seen = {}, queue = [[sc, sr]];
    seen[sr * cols + sc] = true;
    var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    while (queue.length) {
      var cur = queue.shift(), cx = cur[0], cy = cur[1];
      if (cx === tc && cy === tr) break;
      for (i = 0; i < 4; i++) {
        var nx = cx + dirs[i][0], ny = cy + dirs[i][1];
        if (nx < 0 || nx >= cols || ny < 0 || ny >= rows || seen[ny * cols + nx]) continue;
        if (dirs[i][0] === 1 && vW[cy][cx + 1]) continue;
        if (dirs[i][0] === -1 && vW[cy][cx]) continue;
        if (dirs[i][1] === 1 && hW[cy + 1][cx]) continue;
        if (dirs[i][1] === -1 && hW[cy][cx]) continue;
        seen[ny * cols + nx] = true;
        prev[ny * cols + nx] = cy * cols + cx;
        queue.push([nx, ny]);
      }
    }
    if (!seen[tr * cols + tc]) return null;
    var node = tr * cols + tc, start = sr * cols + sc;
    while (prev[node] !== undefined && prev[node] !== start) node = prev[node];
    return { x: (node % cols) * cell + cell / 2, y: Math.floor(node / cols) * cell + cell / 2 };
  }

  function decide(world, memory, helpers) {
    var self = world.self;
    var mem = memory || {};
    if (mem.strafeDir === undefined) { mem.strafeDir = 1; mem.strafeT = 0; mem.stuckT = 0; mem.lastX = self.x; mem.lastY = self.y; mem.escapeT = 0; mem.escapeA = 0; mem.noLosT = 0; }
    var dt = world.dt || 1 / 60;
    var bulletSpeed = (world.arena && world.arena.bulletSpeed) || 470;

    // 最近的活敌人
    var foe = null, foeD = Infinity;
    var tanks = world.tanks || [];
    for (var i = 0; i < tanks.length; i++) {
      var t = tanks[i];
      if (!t.alive || !isEnemy(self, t)) continue;
      var d = dist(self.x, self.y, t.x, t.y);
      if (d < foeD) { foeD = d; foe = t; }
    }
    if (!foe) return { moveX: 0, moveY: 0, aim: self.angle, wantFire: false, memory: mem };

    // 卡住检测：想动却没动，随机换方向绕 0.6 秒
    mem.stuckT += dt;
    if (mem.stuckT > 0.5) {
      if (dist(self.x, self.y, mem.lastX, mem.lastY) < 4 && mem.escapeT <= 0) {
        mem.escapeT = 0.6;
        mem.escapeA = Math.atan2(foe.y - self.y, foe.x - self.x) + (Math.random() < 0.5 ? 1 : -1) * (Math.PI / 2 + Math.random() * 0.6);
      }
      mem.lastX = self.x; mem.lastY = self.y; mem.stuckT = 0;
    }

    // 移动：保持约 240 距离，横移换向
    mem.strafeT -= dt;
    if (mem.strafeT <= 0) { mem.strafeDir = -mem.strafeDir; mem.strafeT = 1.2 + Math.random(); }
    var toFoe = Math.atan2(foe.y - self.y, foe.x - self.x);
    var hasLos = losClear(world, self.x, self.y, foe.x, foe.y);
    mem.noLosT = hasLos ? 0 : (mem.noLosT || 0) + dt;
    var moveX, moveY;
    if (!hasLos) {
      // 看不见敌人就按 BFS 路点绕过去，不顶墙
      var wp = nextWaypoint(world, self, foe);
      if (wp) {
        var wa = Math.atan2(wp.y - self.y, wp.x - self.x);
        moveX = Math.cos(wa); moveY = Math.sin(wa);
      } else { moveX = Math.cos(toFoe); moveY = Math.sin(toFoe); }
    } else {
      var radial = foeD > 280 ? 1 : foeD < 190 ? -0.7 : 0;
      var moveA = toFoe + mem.strafeDir * Math.PI / 2;
      moveX = Math.cos(moveA) * 0.8 + Math.cos(toFoe) * radial;
      moveY = Math.sin(moveA) * 0.8 + Math.sin(toFoe) * radial;
    }

    // 躲弹：敌弹 0.45 秒内会擦过时，垂直于弹道躲（不考虑反弹，初级陪练）
    var bullets = world.bullets || [];
    for (var b = 0; b < bullets.length; b++) {
      var bl = bullets[b];
      if (bl.owner === self.id) continue;
      if (!(self.faction === "F" || bl.faction === "F" || bl.faction !== self.faction)) continue;
      var bs = Math.sqrt(bl.vx * bl.vx + bl.vy * bl.vy) || bulletSpeed;
      var rx = self.x - bl.x, ry = self.y - bl.y;
      var along = (rx * bl.vx + ry * bl.vy) / bs;
      if (along < 0 || along > bs * 0.45) continue;
      var perp = Math.abs(rx * bl.vy - ry * bl.vx) / bs;
      if (perp < (self.radius || 16) + 14) {
        var side = (rx * bl.vy - ry * bl.vx) > 0 ? 1 : -1;
        moveX = (-bl.vy / bs) * side;
        moveY = (bl.vx / bs) * side;
        break;
      }
    }

    if (mem.escapeT > 0) {
      mem.escapeT -= dt;
      moveX = Math.cos(mem.escapeA); moveY = Math.sin(mem.escapeA);
    }

    // 瞄准：简单提前量（按距离/弹速），不算反弹
    var lead = clamp(foeD / bulletSpeed, 0, 0.8);
    var aimX = foe.x + (foe.vx || 0) * lead;
    var aimY = foe.y + (foe.vy || 0) * lead;
    var aim = Math.atan2(aimY - self.y, aimX - self.x);

    // 开火：冷却好、炮塔基本对齐、视线无墙
    var wantFire = false;
    if ((self.cooldown || 0) <= 0 && Math.abs(angleDiff(aim, self.angle)) < 0.08 &&
        (losClear(world, self.x, self.y, aimX, aimY) || mem.noLosT > 2.5)) {
      wantFire = true;
      if (mem.noLosT > 2.5) mem.noLosT = 0; // 久不见敌人就朝方向打一发碰运气（可能反弹）
    }

    var ml = Math.sqrt(moveX * moveX + moveY * moveY) || 1;
    return {
      moveX: clamp(moveX / ml, -1, 1),
      moveY: clamp(moveY / ml, -1, 1),
      aim: aim,
      wantFire: wantFire,
      memory: mem
    };
  }

  var plugin = { id: "sparring", name: "坦克大战初级陪练", decide: decide };
  if (root && root.TankAIPlugins && typeof root.TankAIPlugins.register === "function") {
    root.TankAIPlugins.register(plugin);
  }
  if (typeof module !== "undefined" && module.exports) module.exports = plugin;
})(typeof window !== "undefined" ? window : this);
