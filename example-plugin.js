/*
 * 示例插件：追最近的敌人，直瞄开火。仅演示接口，不是参赛策略。
 */
(function (root) {
  "use strict";
  root.TankAIPlugins.register({
    id: "example",
    name: "Example AI",
    decide: function (world, memory, helpers) {
      var self = world.self;
      var foe = null, best = Infinity;
      for (var i = 0; i < world.tanks.length; i++) {
        var q = world.tanks[i];
        if (!q.alive || q.id === self.id) continue;
        if (self.faction !== "F" && q.faction === self.faction) continue;
        var d = Math.hypot(q.x - self.x, q.y - self.y);
        if (d < best) { best = d; foe = q; }
      }
      if (!foe) return { moveX: 0, moveY: 0, aim: self.angle, wantFire: false, memory: memory };
      var dx = foe.x - self.x, dy = foe.y - self.y;
      var aim = Math.atan2(dy, dx);
      var moveX = best > 220 ? dx / best : 0;
      var moveY = best > 220 ? dy / best : 0;
      var aligned = Math.abs(helpers.angleDiff(aim, self.angle)) < 0.05;
      return {
        moveX: helpers.clamp(moveX, -1, 1),
        moveY: helpers.clamp(moveY, -1, 1),
        aim: aim,
        wantFire: aligned && self.cooldown <= 0,
        memory: memory
      };
    }
  });
})(window);
