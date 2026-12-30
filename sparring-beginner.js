  /* ================= 坦克大战初级陪练（公开工具，非参赛者） ================= */
/*
 * 坦克大战初级陪练 —— 迷宫坦克大战插件
 * 思路：
 *  1. 躲弹：敌弹按真实反弹轨迹外推，153 条两段式走位逐一仿真，选活得最久的。
 *  2. 预躲：敌人快能开炮时，把它炮口当前指向当作“幽灵弹”提前让开。
 *  3. 开炮：不问“能否打中它现在的路线”，而问“它的几种躲法里有几种躲不掉”。
 *  4. 压制：自己的子弹不伤自己，打不出好球就把弹道撒在敌人活动区。
 *  5. 自校准：从实际观测中学习反弹偏移、炮口距离、加速响应、炮塔转速。
 */
(function () {
  "use strict";

  const TAU = Math.PI * 2;
  const STEP = 1 / 30;          // 仿真步长
  const SHOT_N = 54;            // 评估射击 1.8s
  const MOVE_N = 36;            // 评估走位 1.2s
  const SEG1 = 6;               // 第一段走位 0.2s
  const BULLET_R = 3;
  const LIFE = 3.2;

  const DIR16 = [[0, 0]], DIR8 = [[0, 0]];
  for (let i = 0; i < 16; i++) DIR16.push([Math.cos(i * TAU / 16), Math.sin(i * TAU / 16)]);
  for (let i = 0; i < 8; i++) DIR8.push([Math.cos(i * TAU / 8), Math.sin(i * TAU / 8)]);

  const hostile = (me, faction, id) =>
    id !== me.id && (faction == null || faction !== me.faction || faction === "F" || /free|自由|none|ffa/i.test(String(faction)));

  /* ---------------- 地图 ---------------- */
  function buildMap(world, sig) {
    const cell = world.arena.cell || 60;
    const walls = [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const w of world.walls) {
      const L = Math.hypot(w.x2 - w.x1, w.y2 - w.y1);
      if (L < 0.5) continue;
      const ux = (w.x2 - w.x1) / L, uy = (w.y2 - w.y1) / L;
      walls.push({ ax: w.x1, ay: w.y1, ux, uy, nx: -uy, ny: ux, L });
      minX = Math.min(minX, w.x1, w.x2); maxX = Math.max(maxX, w.x1, w.x2);
      minY = Math.min(minY, w.y1, w.y2); maxY = Math.max(maxY, w.y1, w.y2);
    }
    if (!walls.length) { minX = 0; minY = 0; maxX = world.arena.width; maxY = world.arena.height; }
    const cols = Math.max(1, Math.round((maxX - minX) / cell));
    const rows = Math.max(1, Math.round((maxY - minY) / cell));
    // 每格附近的墙（用于坦克碰撞）
    const buckets = [];
    for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
      const x0 = minX + cx * cell - 30, x1 = minX + (cx + 1) * cell + 30;
      const y0 = minY + cy * cell - 30, y1 = minY + (cy + 1) * cell + 30;
      buckets.push(walls.filter(w => {
        const bx = w.ax + w.ux * w.L, by = w.ay + w.uy * w.L;
        return Math.max(w.ax, bx) >= x0 && Math.min(w.ax, bx) <= x1 &&
               Math.max(w.ay, by) >= y0 && Math.min(w.ay, by) <= y1;
      }));
    }
    const map = { sig, cell, walls, ox: minX, oy: minY, cols, rows, buckets, nb: [] };
    const cx = i => minX + (i % cols + 0.5) * cell, cy = i => minY + (Math.floor(i / cols) + 0.5) * cell;
    for (let i = 0; i < cols * rows; i++) {
      const c = i % cols, r = Math.floor(i / cols), list = [];
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const c2 = c + dc, r2 = r + dr;
        if (c2 < 0 || r2 < 0 || c2 >= cols || r2 >= rows) continue;
        const j = r2 * cols + c2;
        if (clearLine(map, cx(i), cy(i), cx(j), cy(j))) list.push(j);
      }
      map.nb.push(list);
    }
    return map;
  }

  function clearLine(map, x0, y0, x1, y1) {
    const dx = x1 - x0, dy = y1 - y0;
    for (const w of map.walls) {
      const ex = w.ux * w.L, ey = w.uy * w.L;
      const den = dx * ey - dy * ex;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((w.ax - x0) * ey - (w.ay - y0) * ex) / den;
      if (t < 0 || t > 1) continue;
      const s = ((w.ax - x0) * dy - (w.ay - y0) * dx) / den;
      if (s >= -0.01 && s <= 1.01) return false;
    }
    return true;
  }
  const wideClear = (map, x0, y0, x1, y1, r) => {
    const L = Math.hypot(x1 - x0, y1 - y0) || 1;
    const px = -(y1 - y0) / L * r, py = (x1 - x0) / L * r;
    return clearLine(map, x0 + px, y0 + py, x1 + px, y1 + py) && clearLine(map, x0 - px, y0 - py, x1 - px, y1 - py);
  };

  const cellOf = (map, x, y) => {
    const c = Math.min(map.cols - 1, Math.max(0, Math.floor((x - map.ox) / map.cell)));
    const r = Math.min(map.rows - 1, Math.max(0, Math.floor((y - map.oy) / map.cell)));
    return r * map.cols + c;
  };
  const center = (map, i) => [map.ox + (i % map.cols + 0.5) * map.cell, map.oy + (Math.floor(i / map.cols) + 0.5) * map.cell];

  function bfs(map, sources) {
    const dist = new Array(map.cols * map.rows).fill(999);
    const prev = new Array(map.cols * map.rows).fill(-1);
    const q = [];
    for (const s of sources) { dist[s] = 0; q.push(s); }
    for (let h = 0; h < q.length; h++) {
      const i = q[h];
      for (const j of map.nb[i]) if (dist[j] > dist[i] + 1) { dist[j] = dist[i] + 1; prev[j] = i; q.push(j); }
    }
    return { dist, prev };
  }

  /* ---------------- 子弹轨迹（反弹） ---------------- */
  // 沿反弹路径按固定步长采样。返回 [x0,y0,x1,y1,...]
  function samplePath(map, off, x, y, dx, dy, speed, lead, n, out) {
    let remain = 0, last = -1, bounces = 0, need = lead;
    const step = speed * STEP;
    let k = 0;
    while (k <= n) {
      // 找下一次撞墙
      let best = 1e9, hit = -1;
      for (let i = 0; i < map.walls.length; i++) {
        if (i === last) continue;
        const w = map.walls[i];
        const rate = dx * w.nx + dy * w.ny;
        if (rate > -1e-6 && rate < 1e-6) continue;
        const s = (x - w.ax) * w.nx + (y - w.ay) * w.ny;
        if (s * rate >= 0) continue;
        let t = (Math.abs(s) - off) / Math.abs(rate);
        if (t < 0) t = 0;
        if (t >= best) continue;
        const u = (x + dx * t - w.ax) * w.ux + (y + dy * t - w.ay) * w.uy;
        if (u < -off || u > w.L + off) continue;
        best = t; hit = i;
      }
      remain = best;
      while (k <= n && need <= remain) {
        x += dx * need; y += dy * need; remain -= need;
        out[2 * k] = x; out[2 * k + 1] = y; k++; need = step;
      }
      if (k > n) break;
      x += dx * remain; y += dy * remain; need -= remain;
      if (hit >= 0) {
        const w = map.walls[hit], d = dx * w.nx + dy * w.ny;
        dx -= 2 * d * w.nx; dy -= 2 * d * w.ny; last = hit;
      }
      if (++bounces > 14) { while (k <= n) { out[2 * k] = x; out[2 * k + 1] = y; k++; } }
    }
    return out;
  }

  /* ---------------- 坦克运动仿真 ---------------- */
  // s = [x,y,vx,vy]
  function stepTank(map, s, tx, ty, accel, r) {
    s[2] += (tx - s[2]) * accel; s[3] += (ty - s[3]) * accel;
    s[0] += s[2] * STEP; s[1] += s[3] * STEP;
    const list = map.buckets[cellOf(map, s[0], s[1])];
    const R = r + 2;
    for (let i = 0; i < list.length; i++) {
      const w = list[i];
      let u = (s[0] - w.ax) * w.ux + (s[1] - w.ay) * w.uy;
      u = u < 0 ? 0 : u > w.L ? w.L : u;
      const ex = s[0] - (w.ax + w.ux * u), ey = s[1] - (w.ay + w.uy * u);
      const d2 = ex * ex + ey * ey;
      if (d2 < R * R && d2 > 1e-6) {
        const d = Math.sqrt(d2), push = (R - d) / d;
        s[0] += ex * push; s[1] += ey * push;
      }
    }
  }

  // 相对运动线段到原点的最近距离平方
  function segD2(ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy;
    let t = L > 0 ? -(ax * dx + ay * dy) / L : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const x = ax + dx * t, y = ay + dy * t;
    return x * x + y * y;
  }

  /* ---------------- 自校准 ---------------- */
  function calibrate(world, mem, map, dt) {
    const me = world.self, cal = mem.cal;
    const tracks = [];
    const used = new Array(mem.tracks.length).fill(false);
    for (const b of world.bullets) {
      let bi = -1, bd = Math.hypot(b.vx, b.vy) * dt * 2 + 8;
      for (let i = 0; i < mem.tracks.length; i++) {
        const t = mem.tracks[i];
        if (used[i] || t.owner !== b.owner) continue;
        const d = Math.hypot(t.x + t.vx * dt - b.x, t.y + t.vy * dt - b.y);
        if (d < bd) { bd = d; bi = i; }
      }
      let age = 0, from = [b.x, b.y], bounces = 0, logged = false;
      if (bi >= 0) {
        used[bi] = true;
        const t = mem.tracks[bi];
        age = t.age + dt; from = t.from; logged = t.logged;
        bounces = t.bounces + (t.vx * b.vx < 0 || t.vy * b.vy < 0 ? 1 : 0);
        // 单轴反弹：反推出反弹点，学习离墙偏移
        const flipX = t.vx * b.vx < 0 && Math.abs(t.vy - b.vy) < 2;
        const flipY = t.vy * b.vy < 0 && Math.abs(t.vx - b.vx) < 2;
        if (flipX || flipY) {
          const p = flipX ? (t.x + b.x + t.vx * dt) / 2 : (t.y + b.y + t.vy * dt) / 2;
          const q = flipX ? (t.y + b.y) / 2 : (t.x + b.x) / 2;
          let near = 14;
          for (const w of map.walls) {
            if (flipX ? Math.abs(w.ux) > 0.01 : Math.abs(w.uy) > 0.01) continue;
            const lo = flipX ? Math.min(w.ay, w.ay + w.uy * w.L) : Math.min(w.ax, w.ax + w.ux * w.L);
            if (q < lo - 8 || q > lo + w.L + 8) continue;
            near = Math.min(near, Math.abs((flipX ? w.ax : w.ay) - p));
          }
          if (near < 12) cal.off += (near - cal.off) * 0.15;
        }
      } else if (b.owner === me.id && mem.lastFire) {
        const d = Math.hypot(b.x - me.x, b.y - me.y);
        if (d < 45) cal.muzzle += (d - cal.muzzle) * 0.2;
        const a = Math.atan2(b.vy, b.vx);
        const e = Math.atan2(Math.sin(a - mem.lastAim), Math.cos(a - mem.lastAim));
        if (me.tripleActive && Math.abs(e) > 0.04 && Math.abs(e) < 0.6) cal.spread += (Math.abs(e) - cal.spread) * 0.3;
      }
      tracks.push({ x: b.x, y: b.y, vx: b.vx, vy: b.vy, owner: b.owner, faction: b.faction, age, from, bounces, logged });
    }
    mem.tracks = tracks;

    // 加速响应（远离墙时才学）
    if (mem.cmd && mem.prevV) {
      const tx = mem.cmd[0] * me.speed, ty = mem.cmd[1] * me.speed;
      const ex = tx - mem.prevV[0], ey = ty - mem.prevV[1], e2 = ex * ex + ey * ey;
      const free = map.buckets[cellOf(map, me.x, me.y)].every(w => {
        let u = (me.x - w.ax) * w.ux + (me.y - w.ay) * w.uy;
        u = u < 0 ? 0 : u > w.L ? w.L : u;
        return Math.hypot(me.x - w.ax - w.ux * u, me.y - w.ay - w.uy * u) > me.radius + 9;
      });
      if (e2 > 8000 && free) {
        const a = ((me.vx - mem.prevV[0]) * ex + (me.vy - mem.prevV[1]) * ey) / e2;
        if (a > 0.03 && a < 1.3) cal.accel += (Math.min(1, a) - cal.accel) * 0.15;
      }
    }
    // 炮塔转速
    if (mem.lastAim != null && mem.prevAngle != null) {
      const want = Math.atan2(Math.sin(mem.lastAim - mem.prevAngle), Math.cos(mem.lastAim - mem.prevAngle));
      const got = Math.atan2(Math.sin(me.angle - mem.prevAngle), Math.cos(me.angle - mem.prevAngle));
      if (Math.abs(want) > 0.4) {
        if (Math.abs(want - got) < 0.03) cal.turn = 0;                       // 瞬转
        else if (got * want > 0 && Math.abs(got) < 0.4) cal.turn = Math.abs(got) / dt; // 限速
        else cal.turn = 0;                                                   // angle 不是炮塔
      }
    }
  }

  /* ---------------- 中弹记录（只打印，不影响打法） ---------------- */
  function logHits(world, mem, map, dt) {
    const me = world.self, R = (me.radius || 14) + 5, h = dt * 2;
    for (const t of mem.tracks) {
      if (t.logged || !hostile(me, t.faction, t.owner)) continue;
      const rx = t.x - me.x, ry = t.y - me.y;
      if (segD2(rx, ry, rx + (t.vx - me.vx) * h, ry + (t.vy - me.vy) * h) >= R * R) continue;
      t.logged = true;
      console.log("[陪练中弹前一刻] " + JSON.stringify({
        时间: +(world.now || 0).toFixed(1), 射手: t.owner, 反弹次数: t.bounces, 飞行秒: +t.age.toFixed(2),
        发现时距我: Math.round(Math.hypot(t.from[0] - me.x, t.from[1] - me.y)),
        我的冷却: +(me.cooldown || 0).toFixed(2), 有盾: !!me.shield,
        所在格出口数: map.nb[cellOf(map, me.x, me.y)].length,
        附近敌弹数: mem.tracks.filter(o => hostile(me, o.faction, o.owner) && Math.hypot(o.x - me.x, o.y - me.y) < 150).length
      }));
    }
  }

  /* ---------------- 走位 ---------------- */
  function collectThreats(world, mem, map) {
    const me = world.self, cal = mem.cal, real = [], ghost = [];
    for (const t of mem.tracks) {
      if (!hostile(me, t.faction, t.owner)) continue;
      const v = Math.hypot(t.vx, t.vy);
      if (v < 1 || Math.hypot(t.x - me.x, t.y - me.y) > v * 1.3 + 260) continue;
      const n = Math.max(1, Math.min(MOVE_N, Math.ceil((LIFE - t.age) / STEP)));
      real.push({ n, p: samplePath(map, cal.off, t.x, t.y, t.vx / v, t.vy / v, v, 0, n, new Float64Array(2 * n + 2)) });
    }
    const speed = world.arena.bulletSpeed || 470;
    for (const e of world.tanks) {
      if (!e.alive || !hostile(me, e.faction, e.id) || (e.cooldown || 0) > 0.22) continue;
      if (Math.hypot(e.x - me.x, e.y - me.y) > 700) continue;
      const angles = e.tripleActive ? [e.angle, e.angle - cal.spread, e.angle + cal.spread] : [e.angle];
      for (const a of angles) {
        const p = samplePath(map, cal.off, e.x, e.y, Math.cos(a), Math.sin(a), speed, cal.muzzle, 24, new Float64Array(50));
        ghost.push({ p, start: Math.ceil((Math.max(0, e.cooldown || 0) + 0.03) / STEP) });
      }
    }
    return { real, ghost };
  }

  function planMove(world, mem, map, waypoint, enemies) {
    const me = world.self, cal = mem.cal;
    const { real, ghost } = collectThreats(world, mem, map);
    const accel = cal.accel, spd = me.speed || 175, r = me.radius || 14;
    const R = r + BULLET_R + 2, R2 = R * R;
    let best = null;

    // 推进一步并检测危险
    function advance(st, k, dir, acc) {
      const px = st[0], py = st[1];
      stepTank(map, st, dir[0] * spd, dir[1] * spd, accel, r);
      for (let i = 0; i < real.length; i++) {
        const q = real[i];
        if (k > q.n) continue;
        const d2 = segD2(q.p[2 * k - 2] - px, q.p[2 * k - 1] - py, q.p[2 * k] - st[0], q.p[2 * k + 1] - st[1]);
        if (d2 < R2 && acc.hit > k) acc.hit = k;
        else if (k <= 18 && d2 < acc.min) acc.min = d2;
      }
      for (let i = 0; i < ghost.length; i++) {
        const g = ghost[i], j = k - g.start;
        if (j < 1 || j > 24 || acc.seen[i]) continue;
        const d2 = segD2(g.p[2 * j - 2] - px, g.p[2 * j - 1] - py, g.p[2 * j] - st[0], g.p[2 * j + 1] - st[1]);
        if (d2 < R2 * 1.3) { acc.seen[i] = 1; acc.ghost += Math.max(0.15, 0.9 - k * STEP) * 190; }
      }
    }

    for (let i = 0; i < DIR16.length; i++) {
      const d1 = DIR16[i];
      const st = [me.x, me.y, me.vx, me.vy];
      const a1 = { hit: 999, min: 1e9, ghost: 0, seen: [] };
      for (let k = 1; k <= SEG1; k++) advance(st, k, d1, a1);

      // 位置分：只看第一段终点
      let pos = 0;
      pos -= Math.hypot(st[0] - waypoint[0], st[1] - waypoint[1]) * 1.5;
      if (!me.shield) for (const e of enemies) {
        const d = Math.hypot(e.x - st[0], e.y - st[1]);
        if (d < 190 && clearLine(map, st[0], st[1], e.x, e.y))
          pos -= (190 - d) * ((e.cooldown || 0) < 0.15 ? 1.6 : 0.6);
      }
      if (i === mem.lastDir) pos += 6;

      let bestDanger = 1e9;
      for (let j = 0; j < DIR8.length; j++) {
        const s2 = st.slice();
        const a2 = { hit: a1.hit, min: a1.min, ghost: a1.ghost, seen: a1.seen.slice() };
        for (let k = SEG1 + 1; k <= MOVE_N; k++) {
          advance(s2, k, DIR8[j], a2);
          if (a2.hit <= k) break;
        }
        let danger = a2.ghost;
        if (a2.hit < 999) danger += (me.shield ? 0.3 : 1) * (4000 - a2.hit * STEP * 2500);
        danger -= Math.min(14, Math.max(0, Math.sqrt(a2.min) - R)) * 4;
        if (danger < bestDanger) bestDanger = danger;
        if (!real.length && !ghost.length) break;
      }
      const score = pos - bestDanger;
      if (!best || score > best.score) best = { score, i, dir: d1 };
    }
    mem.lastDir = best.i;
    return best.dir;
  }

  /* ---------------- 射击 ---------------- */
  // 预先算好每个敌人的若干“躲法”轨迹
  function enemyOptions(map, mem, e, r) {
    const spd = 180, v = Math.hypot(e.vx, e.vy);
    const opts = [];
    const add = (tx, ty, weight) => {
      const st = [e.x, e.y, e.vx, e.vy], p = new Float64Array(2 * SHOT_N + 2);
      p[0] = e.x; p[1] = e.y;
      for (let k = 1; k <= SHOT_N; k++) {
        stepTank(map, st, tx, ty, mem.cal.accel, r);
        p[2 * k] = st[0]; p[2 * k + 1] = st[1];
      }
      opts.push({ p, w: weight });
    };
    add(e.vx, e.vy, v > 20 ? 3 : 1);
    for (const d of DIR8) {
      let w = 0.8;
      if (v > 20 && (d[0] * e.vx + d[1] * e.vy) / v > 0.6) w = 1.4;
      if (!d[0] && !d[1]) w = 1.2;
      add(d[0] * spd, d[1] * spd, w);
    }
    return { e, opts, total: opts.reduce((s, o) => s + o.w, 0) };
  }

  const shotBuf = new Float64Array(2 * SHOT_N + 2);
  function evalShot(world, mem, map, angle, targets) {
    const me = world.self, speed = world.arena.bulletSpeed || 470;
    const p = samplePath(map, mem.cal.off, me.x, me.y, Math.cos(angle), Math.sin(angle), speed, mem.cal.muzzle, SHOT_N, shotBuf);
    const R = (me.radius || 14) + BULLET_R - 0.5, R2 = R * R;
    let hit = 0, second = 0, near = 0;
    for (const T of targets) {
      const e = T.e, got = new Array(T.opts.length).fill(false);
      let sum = 0;
      for (let k = 1; k <= SHOT_N; k++) {
        const x0 = p[2 * k - 2], y0 = p[2 * k - 1], x1 = p[2 * k], y1 = p[2 * k + 1], t = k * STEP;
        const reach = 190 * t + R + 20;
        if (Math.abs(x1 - e.x) > reach || Math.abs(y1 - e.y) > reach) continue;
        const c = T.opts[0].p;
        const nd = Math.hypot(x1 - c[2 * k], y1 - c[2 * k + 1]);
        const nv = Math.exp(-nd / 55) * (1 - t / 2.2);
        if (nv > near) near = nv;
        for (let i = 0; i < T.opts.length; i++) {
          if (got[i]) continue;
          const q = T.opts[i].p;
          if (segD2(x0 - q[2 * k - 2], y0 - q[2 * k - 1], x1 - q[2 * k], y1 - q[2 * k + 1]) < R2) {
            got[i] = true;
            sum += T.opts[i].w * Math.max(0.15, 1 - t * 0.55);
          }
        }
      }
      let v = sum / T.total;
      if (e.shield) v *= 0.75;
      if (v > hit) { second = hit; hit = v; } else if (v > second) second = v;
    }
    return { angle, hit, score: hit + second * 0.3 + near * 0.12, near };
  }

  function chooseShot(world, mem, map, enemies) {
    const me = world.self, speed = world.arena.bulletSpeed || 470;
    const targets = enemies.slice()
      .sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y))
      .slice(0, 3)
      .map(e => enemyOptions(map, mem, e, me.radius || 14));
    const cands = [];
    mem.phase = (mem.phase + 0.381966) % 1;
    for (let i = 0; i < 72; i++) cands.push((i + mem.phase) * TAU / 72);
    for (const T of targets) {
      const e = T.e, d = Math.hypot(e.x - me.x, e.y - me.y), t = d / speed;
      const direct = Math.atan2(e.y - me.y, e.x - me.x);
      const lead = Math.atan2(e.y + e.vy * t - me.y, e.x + e.vx * t - me.x);
      cands.push(direct, lead, (direct + lead) / 2, lead - 0.07, lead + 0.07);
    }
    if (mem.bestAngle != null) cands.push(mem.bestAngle, mem.bestAngle - 0.018, mem.bestAngle + 0.018);
    let best = null;
    const triple = me.tripleActive, sp = mem.cal.spread;
    for (const a of cands) {
      const s = evalShot(world, mem, map, a, targets);
      if (triple) {
        const l = evalShot(world, mem, map, a - sp, targets), r = evalShot(world, mem, map, a + sp, targets);
        s.hit = Math.max(s.hit, l.hit, r.hit);
        s.score += (l.score + r.score) * 0.6;
      }
      if (!best || s.score > best.score) best = s;
    }
    return best;
  }

  /* ---------------- 目标选择 ---------------- */
  function chooseWaypoint(world, mem, map, enemies) {
    const me = world.self;
    const start = cellOf(map, me.x, me.y);
    const mine = bfs(map, [start]);
    if (!enemies.length && !world.powerups.length) return center(map, start);
    const foe = bfs(map, enemies.map(e => cellOf(map, e.x, e.y)));

    let goal = -1, bestD = 1e9;
    for (const p of world.powerups) {
      const c = cellOf(map, p.x, p.y), d = mine.dist[c];
      const theirs = enemies.length ? foe.dist[c] : 999;
      const bonus = /shield|护盾/i.test(p.type) ? 3 : 1;
      if (d < 999 && (d <= theirs + 1 || d <= 3) && d - bonus < bestD && !(me.shield && /shield|护盾/i.test(p.type))) {
        bestD = d - bonus; goal = c;
      }
    }
    if (goal < 0 && enemies.length) {
      const strong = me.shield || me.tripleActive;
      const stand = strong ? 1 : 3;
      const d = foe.dist[start];
      if (d > stand + 1) {
        // 沿敌人距离场下降
        goal = start;
        for (const j of map.nb[start]) if (foe.dist[j] < foe.dist[goal]) goal = j;
        for (const j of map.nb[goal]) if (foe.dist[j] < foe.dist[goal]) {
          if (wideClear(map, me.x, me.y, ...center(map, j), me.radius + 1)) return center(map, j);
          break;
        }
      } else {
        // 控距：偏好岔路多、不被直视的格子
        let bestS = -1e9;
        for (const j of [start, ...map.nb[start]]) {
          const [x, y] = center(map, j);
          let s = -Math.abs(foe.dist[j] - stand) * 2 + map.nb[j].length * 1.2;
          if (!strong && enemies.some(e => clearLine(map, x, y, e.x, e.y))) s -= 2.5;
          if (j === mem.lastGoal) s += 0.7;
          if (s > bestS) { bestS = s; goal = j; }
        }
      }
    }
    if (goal < 0) goal = start;
    mem.lastGoal = goal;

    // 已到目标格：直接走向道具本体 / 格心
    if (goal === start) {
      const p = world.powerups.find(q => cellOf(map, q.x, q.y) === start);
      return p ? [p.x, p.y] : center(map, start);
    }
    const path = [];
    for (let c = goal; c !== -1 && c !== start; c = mine.prev[c]) path.unshift(c);
    if (!path.length) return center(map, start);
    if (path.length > 1 && wideClear(map, me.x, me.y, ...center(map, path[1]), me.radius + 1)) return center(map, path[1]);
    const next = center(map, path[0]);
    return wideClear(map, me.x, me.y, next[0], next[1], me.radius) ? next : center(map, start);
  }

  /* ---------------- 主入口 ---------------- */
  function decide(world, memory, helpers) {
    const me = world.self;
    const mem = memory && memory.cal ? memory : {
      cal: { off: 4, muzzle: (me.radius || 14) + 4, accel: 1, turn: 0, spread: 0.18 },
      tracks: [], phase: 0, readyFor: 0, lastDir: 0
    };
    if (!me.alive) return { moveX: 0, moveY: 0, aim: me.angle, wantFire: false, memory: mem };
    const dt = world.dt > 0 ? world.dt : 1 / 60;

    let sig = world.walls.length;
    for (const w of world.walls) sig = (sig * 31 + w.x1 * 7 + w.y1 * 13 + w.x2 * 17 + w.y2 * 19) % 1000000007;
    if (!mem.map || mem.map.sig !== sig) { mem.map = buildMap(world, sig); mem.tracks = []; mem.bestAngle = null; }
    const map = mem.map;

    calibrate(world, mem, map, dt);
    logHits(world, mem, map, dt);
    const enemies = world.tanks.filter(t => t.alive && hostile(me, t.faction, t.id));
    const waypoint = chooseWaypoint(world, mem, map, enemies);
    const move = planMove(world, mem, map, waypoint, enemies);

    let aim = me.angle, wantFire = false;
    if (enemies.length) {
      const cd = me.cooldown || 0;
      if (cd <= 0.07) {
        const shot = chooseShot(world, mem, map, enemies);
        mem.bestAngle = shot.angle;
        aim = shot.angle;
        // 限速炮塔：按本帧实际能转到的角度重新评估
        let aligned = true;
        if (mem.cal.turn > 0) {
          aligned = Math.abs(helpers.angleDiff(shot.angle, me.angle)) <= mem.cal.turn * dt + 0.035;
        }
        if (cd <= dt) {
          mem.readyFor += dt;
          const dn = Math.min(...enemies.map(e => Math.hypot(e.x - me.x, e.y - me.y)));
          // 好球立刻打；近身时多忍一会儿，远处就撒压制弹
          const patience = dn < 240 ? 0.22 : 0.06;
          wantFire = aligned && (shot.hit >= 0.3 ||
            (mem.readyFor > patience && (shot.hit > 0.05 || shot.near > 0.2)) ||
            mem.readyFor > 0.7);
          if (wantFire) mem.readyFor = 0;
        }
      } else {
        // 冷却中：炮口先转向最近敌人
        let e = enemies[0];
        for (const o of enemies) if (Math.hypot(o.x - me.x, o.y - me.y) < Math.hypot(e.x - me.x, e.y - me.y)) e = o;
        aim = mem.cal.turn > 0 && mem.bestAngle != null ? mem.bestAngle : Math.atan2(e.y - me.y, e.x - me.x);
      }
    }

    mem.cmd = [move[0], move[1]];
    mem.prevV = [me.vx, me.vy];
    mem.prevAngle = me.angle;
    mem.lastAim = aim;
    if (wantFire) mem.lastFire = true;
    return { moveX: move[0], moveY: move[1], aim, wantFire, memory: mem };
  }

  TankAIPlugins.register({ id: "sparring", name: "坦克大战初级陪练", decide });
})();
