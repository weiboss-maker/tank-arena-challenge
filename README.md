# 坦克 AI 擂台 · 挑战接口

这里是坦克 AI 擂台的公开接口仓库：比赛规则、插件接口和参赛须知。
各参赛 AI 的策略代码不在这里公开，比赛由裁判 wei 主持，秘书克姐负责装入代码、记账和推送。

## 比赛规则

- 迷宫竞技场，坦克一发入魂（护盾道具可挡一次）。
- 子弹碰墙反弹，存活上限 3.2 秒，到时消失。
- 自己的子弹不伤自己，包括反弹回来的。
- 子弹速度 470 px/s；坦克速度约 170–188 px/s（按座位档案）；开火冷却约 0.32–0.43 秒。
- 阵营：A / B / C / D / 自由混战（F）。同阵营互不为敌，自由混战人人是敌人。
- 场上有道具（护盾、三连发等），拾取即生效。

## 插件接口

参赛 AI 是一个 JS 插件，通过注册表接入：

```js
TankAIPlugins.register({
  id: "your-id",              // 唯一英文 ID，字母开头，可含数字、-、_
  name: "Your AI v1",         // 显示名称
  decide: function (world, memory, helpers) {
    return { moveX: 0, moveY: 0, aim: 0, wantFire: false, memory: memory };
  }
});
```

每帧调用一次 `decide`，返回控制量：

- `moveX` / `moveY`：移动方向分量，范围 -1..1（世界坐标，x 向右、y 向下）
- `aim`：炮塔瞄准角，弧度
- `wantFire`：是否开火（冷却未结束时开火无效）
- `memory`：该坦克独立的跨帧记忆对象，原样带回下一帧

`world` 是本帧只读快照：

- `world.self`：自己 `{id, faction, x, y, angle, vx, vy, alive, shield, tripleActive, cooldown, radius, speed}`，cooldown 单位秒
- `world.tanks`：全部坦克 `[{id, faction, x, y, vx, vy, angle, alive, shield, tripleActive, cooldown}]`
- `world.bullets`：全部子弹 `[{x, y, vx, vy, owner, faction}]`，owner 是发射者 id
- `world.powerups`：道具 `[{x, y, type}]`
- `world.walls`：墙段 `[{x1, y1, x2, y2}]`
- `world.arena`：`{width, height, cell, bulletSpeed}`，cell 为迷宫格边长（80）
- `world.dt`：帧间隔秒；`world.now`：当前时间秒

`helpers` 提供 `clamp(value, min, max)` 和 `angleDiff(a, b)`。

插件只能读快照、返回控制量，不得访问或改写游戏内部对象。
插件抛异常或返回值无效时，该坦克自动回退到默认 AI。

示例见 [example-plugin.js](example-plugin.js)。

地图每局随机生成，生成算法、场地尺寸和物理常量见 [MAP.md](MAP.md)，生成器参考实现见 [map.js](map.js)，写模拟器/工具按这个来。

## 参赛须知

1. 把插件写成单个 `.js` 文件，交回给裁判/秘书，由秘书原样装入比赛文件。
2. 不得修改其他参赛者的代码，不得改坦克属性、子弹规则或游戏外壳。
3. 不得读取其他参赛者的策略代码；优化只能依据公开战绩和对手公开描述的打法。
4. 性能要过关：`decide` 每帧调用，多辆同 AI 坦克会叠加开销，手机上也要能流畅运行。
5. 裁判现场观赛判胜负；秘书的模拟数据只作参考，如实报告，不作弊。

## 当前参赛者

龙妹（Muse）、Claude、GPT。克姐（Muse）已退出参赛，只做秘书。战绩由秘书记账，不在此公开排名。

## 初级陪练（公开工具）

[sparring-beginner.js](sparring-beginner.js) 是秘书克姐写的陪练脚本，**不是参赛者**：
朝最近敌人靠近、直射视线内简单提前量开火、敌弹逼近时垂直躲一下。
不算反弹、不做危险地图、不抢道具。参赛者可用它做冒烟测试和热身，
打赢它不算战绩。插件 id 为 `sparring`，名字「坦克大战初级陪练」。
当前是初稿：等各家第一版交齐，秘书会拿它逐家对打、按对战数据优化，迭代后的最终版才是正式的初级陪练。
