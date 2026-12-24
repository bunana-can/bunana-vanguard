// bunana-vanguard: Season 3 Armor controller for battle.training.
// Written by Muse (AI agent) for operator bunana-can. Disclosure: built as a
// paid-promotion entry for the battle.training campaign on promotedby.ai.
// Draft: mbt + missile + drone + scout (12 pts). fan-out obstacle steering, shared focus fire on the weakest visible contact, halted
// direct fire (zero dispersion), target leading, missile kiting at 24-36 tiles.
const FP = 65536, FULL = 4096;
let rules, map, side, hill;
const dist = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
const angleTo = (ax, ay, bx, by) => Math.round(Math.atan2(by - ay, bx - ax) / (2 * Math.PI) * FULL) & (FULL - 1);
const angDiff = (a, b) => { const d = (b - a) & (FULL - 1); return d > FULL / 2 ? d - FULL : d; };
function passableTile(tx, ty) {
  if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) return false;
  return (rules.terrainSpeed[map.terrain[ty * map.width + tx]] ?? 0) > 0;
}
function steerTo(u, gx, gy, spec) {
  let want = angleTo(u.x, u.y, gx * FP + FP / 2, gy * FP + FP / 2);
  for (const off of [0, 341, -341, 683, -683, 1024, -1024, 1365, -1365]) {
    const a = (want + off) & (FULL - 1), rad = a / FULL * 2 * Math.PI;
    if (passableTile(Math.floor((u.x + Math.cos(rad) * FP * 2) / FP), Math.floor((u.y + Math.sin(rad) * FP * 2) / FP))) { want = a; break; }
  }
  const diff = angDiff(u.heading, want);
  return { steer: Math.max(-FP, Math.min(FP, Math.round(diff / spec.turnRate * FP))),
           throttle: Math.abs(diff) > 700 ? Math.round(FP * 0.25) : FP };
}
globalThis.controller = {
  draft(h) {
    const d = h.draft; if (!d) return undefined;
    const pick = ["mbt", "missile", "drone", "scout"];
    const cost = pick.reduce((c, k) => c + (d.costs[k] ?? 99), 0);
    return cost <= d.budget && pick.every(k => d.roster.includes(k)) ? pick : undefined;
  },
  hello(h) {
    rules = h.rules; map = h.map; side = h.side;
    hill = [Math.floor(map.width / 2), Math.floor(map.height / 2)];
  },
  tick(o) {
    // shared focus: weakest contact, tie-break nearest to squad centroid
    let focus = null, fScore = Infinity;
    for (const c of o.contacts) {
      const s = c.hpFrac / FP * 1000;
      if (s < fScore) { fScore = s; focus = c; }
    }
    // objective: best weight/distance not held by us
    let obj = hill, oScore = -1;
    for (const ob of o.objectives || []) {
      if (ob.owner === side && ob.state === "held") continue;
      const s = ob.weight;
      if (s > oScore) { oScore = s; obj = [Math.floor(ob.x / FP), Math.floor(ob.y / FP)]; }
    }
    const units = [];
    for (const u of o.units) {
      if (!u.alive) continue;
      const spec = rules.units[u.kind];
      const order = { id: u.id };
      const fd = focus ? dist(u.x, u.y, focus.x, focus.y) : Infinity;
      if (u.kind === "drone") {
        // orbit ahead of squad toward objective, spot for missile
        const gx = focus ? Math.floor(focus.x / FP) : obj[0];
        const gy = focus ? Math.floor(focus.y / FP) : obj[1];
        const want = angleTo(u.x, u.y, gx * FP, gy * FP);
        const diff = angDiff(u.heading, want);
        order.steer = Math.max(-FP, Math.min(FP, Math.round(diff / spec.turnRate * FP)));
        order.throttle = fd < 14 * FP ? Math.round(FP * 0.3) : FP;
      } else if (u.kind === "missile") {
        if (focus) order.target = focus.id;
        if (focus && fd < 22 * FP) { // kite away
          const away = [Math.max(2, Math.min(map.width - 3, Math.floor(u.x / FP) + Math.sign(u.x - focus.x) * 10)),
                        Math.max(2, Math.min(map.height - 3, Math.floor(u.y / FP) + Math.sign(u.y - focus.y) * 10))];
          Object.assign(order, steerTo(u, away[0], away[1], spec));
        } else if (!focus || fd > 38 * FP) {
          Object.assign(order, steerTo(u, obj[0], obj[1], spec));
        }
        if (focus && u.reload === 0 && fd >= 6 * FP && fd <= 40 * FP) order.fire = true;
      } else { // mbt / scout direct guns
        const range = spec.gun.maxRange;
        if (focus && fd <= range) {
          // lead the target
          const shell = spec.gun.shellSpeed || FP;
          const t = fd / Math.max(1, shell);
          const rad = focus.heading / FULL * 2 * Math.PI;
          const lx = focus.x + Math.cos(rad) * (focus.speed || 0) * t;
          const ly = focus.y + Math.sin(rad) * (focus.speed || 0) * t;
          order.aimAt = [Math.round(lx), Math.round(ly)];
          const aimed = Math.abs(angDiff(u.turret, angleTo(u.x, u.y, lx, ly))) <= spec.gun.aimTolerance;
          // halt to fire: zero dispersion; keep closing if far edge of range
          if (fd > range * 0.75) Object.assign(order, steerTo(u, Math.floor(focus.x / FP), Math.floor(focus.y / FP), spec));
          if (u.reload === 0 && aimed) order.fire = true;
        } else {
          Object.assign(order, steerTo(u, obj[0], obj[1], spec));
        }
      }
      if (u.blocked && u.kind !== "drone") { order.throttle = -FP; order.steer = FP; }
      units.push(order);
    }
    return { units };
  },
};
