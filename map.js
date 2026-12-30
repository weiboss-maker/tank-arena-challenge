/* Tank Arena 地图生成器（参考实现，与正式比赛同一算法）
 * 用法：const { genMaze } = require("./map.js");
 *       const map = genMaze({ portrait: true });          // 竖屏 8x10
 *       const map2 = genMaze({ cols: 12, rows: 7, cell: 80, rng: Math.random });
 * 返回 { cols, rows, cell, width, height, vWalls, hWalls, walls }
 * walls 为线段列表 [{x1,y1,x2,y2}]，与插件拿到的 world.walls 同格式。
 */
"use strict";

function genMaze(opts) {
  opts = opts || {};
  var portrait = opts.portrait !== false;
  var COLS = opts.cols || (portrait ? 8 : 12);
  var ROWS = opts.rows || (portrait ? 10 : 7);
  var CELL = opts.cell || 80;
  var rand = opts.rng || Math.random;
  var r, c;

  var vWalls = [], hWalls = [];
  for (r = 0; r < ROWS; r++) { vWalls.push([]); for (c = 0; c <= COLS; c++) vWalls[r].push(true); }
  for (r = 0; r <= ROWS; r++) { hWalls.push([]); for (c = 0; c < COLS; c++) hWalls[r].push(true); }

  // 随机 DFS 打通生成树，保证全图连通
  var visited = [], stack = [[0, 0]];
  for (r = 0; r < ROWS; r++) { visited.push([]); for (c = 0; c < COLS; c++) visited[r].push(false); }
  visited[0][0] = true;
  var dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (stack.length) {
    var cur = stack[stack.length - 1], cx = cur[0], cy = cur[1];
    var opts2 = [];
    for (var i = 0; i < 4; i++) {
      var nx = cx + dirs[i][0], ny = cy + dirs[i][1];
      if (nx >= 0 && nx < COLS && ny >= 0 && ny < ROWS && !visited[ny][nx]) opts2.push(dirs[i]);
    }
    if (!opts2.length) { stack.pop(); continue; }
    var d = opts2[(rand() * opts2.length) | 0];
    if (d[0] === 1) vWalls[cy][cx + 1] = false;
    if (d[0] === -1) vWalls[cy][cx] = false;
    if (d[1] === 1) hWalls[cy + 1][cx] = false;
    if (d[1] === -1) hWalls[cy][cx] = false;
    visited[cy + d[1]][cx + d[0]] = true;
    stack.push([cx + d[0], cy + d[1]]);
  }
  // 随机再拆约 24% 内墙，形成环路和开阔区
  for (r = 0; r < ROWS; r++) for (c = 1; c < COLS; c++)
    if (vWalls[r][c] && rand() < 0.24) vWalls[r][c] = false;
  for (r = 1; r < ROWS; r++) for (c = 0; c < COLS; c++)
    if (hWalls[r][c] && rand() < 0.24) hWalls[r][c] = false;

  var walls = [];
  for (r = 0; r < ROWS; r++) for (c = 0; c <= COLS; c++)
    if (vWalls[r][c]) walls.push({ x1: c * CELL, y1: r * CELL, x2: c * CELL, y2: (r + 1) * CELL });
  for (r = 0; r <= ROWS; r++) for (c = 0; c < COLS; c++)
    if (hWalls[r][c]) walls.push({ x1: c * CELL, y1: r * CELL, x2: (c + 1) * CELL, y2: r * CELL });

  return {
    cols: COLS, rows: ROWS, cell: CELL,
    width: COLS * CELL, height: ROWS * CELL,
    vWalls: vWalls, hWalls: hWalls, walls: walls
  };
}

if (typeof module !== "undefined" && module.exports) module.exports = { genMaze: genMaze };
