/**
 * Runs inside the page, before the game's own code (see playtest.mjs).
 * Takes over requestAnimationFrame, so the game can be stepped at a fixed rate
 * as fast as the machine allows, and drawing happens only when asked for.
 */
(() => {
  // The game loop is not the only one that asks for frames: screens animate too.
  let pending = new Map();
  let handle = 0;
  let clock = 0;
  window.requestAnimationFrame = (callback) => {
    pending.set(++handle, callback);
    return handle;
  };
  window.cancelAnimationFrame = (id) => pending.delete(id);
  const DT = 1000 / 30;
  const bot = (window.__bot = { log: [], draw: false, hooked: false });

  /** Advances the game by a number of 30 Hz frames. */
  bot.frames = (count) => {
    const ctx = window.__shikhar;
    if (!bot.hooked && ctx) bot.hook(ctx);
    if (!clock) clock = performance.now();
    for (let i = 0; i < count; i++) {
      clock += DT + 0.01;
      const due = pending;
      pending = new Map();
      for (const callback of due.values()) callback(clock);
    }
  };

  bot.hook = (ctx) => {
    bot.hooked = true;
    const draw = ctx.render.render.bind(ctx.render);
    ctx.render.render = (dt) => {
      // A scenario may hold the camera where it wants it for a picture.
      bot.camera?.();
      if (bot.draw) draw(dt);
    };
    const note = (type, data) => bot.log.push({ t: +ctx.clock.now.toFixed(2), z: +ctx.player.position.z.toFixed(1), type, ...data });
    const e = ctx.events;
    e.on('player:damaged', (d) => note('damage', { source: d.source, amount: +d.amount.toFixed(1), left: Math.round(d.healthAfter), ...(d.source === 'ropeBridge' ? { trail: (bot.trail ?? []).slice(-8).join(' ') } : {}) }));
    e.on('player:died', (d) => note('died', { cause: d.cause }));
    e.on('run:stageEntered', (d) => note('stage', { index: d.index, biome: d.biome }));
    e.on('checkpoint:reached', (d) => note('checkpoint', { index: d.index }));
    e.on('run:summit', () => {
      note('summit', {});
      bot.done = true;
    });
    e.on('hazard:triggered', (d) => note('hazard', { kind: d.kind }));
    e.on('creature:spawned', (d) => note('spawned', { kind: d.kind }));
    e.on('creature:alert', (d) => note('alert', { kind: d.kind }));
    e.on('creature:attack', (d) => note('attack', { kind: d.kind }));
    e.on('creature:died', (d) => note('killed', { kind: d.kind }));
    e.on('item:collected', (d) => note('item', { kind: d.kind, amount: d.amount }));
    e.on('item:used', (d) => note('used', { kind: d.kind }));
    e.on('thrill:nearMiss', (d) => note('close', { source: d.source }));
    e.on('thrill:cinematic', (d) => note('cinematic', { kind: d.kind, seconds: d.seconds }));
    e.on('setPiece:started', (d) => note('piece', { kind: d.kind }));
    e.on('setPiece:ended', (d) => note('pieceEnd', { kind: d.kind, survived: d.survived }));
    e.on('ui:toast', (d) => note('toast', { key: d.key }));
  };

  /** Points the stick so the hero moves along a world direction, whatever the camera does. */
  bot.push = (dx, dz, amount = 1) => {
    const { input, render } = window.__shikhar;
    const m = render.camera.matrixWorld.elements;
    let fx = -m[8], fz = -m[10];
    const f = Math.hypot(fx, fz) || 1;
    fx /= f; fz /= f;
    const d = Math.hypot(dx, dz) || 1;
    dx /= d; dz /= d;
    input.setMove((-dx * fz + dz * fx) * amount, (dx * fx + dz * fz) * amount);
  };

  bot.teleport = (z, dx = 0) => {
    const { player, world } = window.__shikhar;
    const x = world.pathCenterX(z) + dx;
    player.position.set(x, world.heightAt(x, z), z);
    player.velocity.set(0, 0, 0);
  };

  /**
   * Plays the run with a simple head. Options:
   *   until   stop at this z           frames  stop after this many frames
   *   fight   strike what comes close  dodge   chance to answer a wind-up with a roll
   *   sprint  run when rested          tools   drink tea, throw flares, light the lantern
   *   avoid   chance to notice an open crevasse, ice or falling rocks and act on it
   *   react   chance to understand and follow what a set piece asks for
   *   herbs   walk to pickups near the trail     sample  metres between samples
   */
  bot.play = (o = {}) => {
    const ctx = window.__shikhar;
    const { player, world, input, vitals, creatures, gameplay } = ctx;
    const samples = [];
    const stuck = [];
    let nextSample = player.position.z;
    let bestZ = player.position.z;
    let since = 0;
    let side = 0;
    let sideTime = 0;
    let seen = -1;
    let willDodge = false;
    let strike = 0;
    let seed = o.seed ?? 1;
    const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let frame = 0;
    let piece = null;
    let follows = true;
    bot.done = false;
    for (; frame < (o.frames ?? 20000); frame++) {
      if (bot.done || ctx.flow.state !== 'run' || (gameplay.run && gameplay.run.down)) break;
      const p = player.position;
      if (p.z >= (o.until ?? Infinity)) break;
      // The last steps, to tell from the log how a fall came about.
      if (frame % 6 === 0) {
        const c = creatures.list().reduce((n, k) => (!n || k.distance < n.distance ? k : n), null);
        (bot.trail ??= []).push(`${p.x.toFixed(1)},${p.z.toFixed(1)},${player.state}${c && c.distance < 12 ? `,${c.kind}${c.distance.toFixed(0)}${c.state}` : ''}`);
        if (bot.trail.length > 24) bot.trail.shift();
      }
      const lead = Math.max(3, Math.hypot(player.velocity.x, player.velocity.z));
      let tx = world.pathCenterX(p.z + lead) - p.x;
      let tz = lead;
      // At the shrine with its guard still up: turn and face it.
      let foe = null;
      for (const c of creatures.list()) if (!foe || c.distance < foe.distance) foe = c;
      const threat = creatures.list().find((c) => (c.state === 'windup' || (c.state === 'travel' && c.attack.travel > 0.5)) && c.distance < (c.attack.maxRange > 9 && c.attack.travel > 0.5 ? 16 : 9));
      strike -= 1 / 30;
      // Cross a bridge first; what lies on the other bank is reached from there.
      const crossing = world.features.some((f) => f.kind === 'bridge' && Math.abs(f.position.z - p.z) < f.radius + 6);
      if (o.herbs && !crossing) {
        const items = window.__shikharGameplay.items.items;
        let best = o.herbs;
        for (const i of items) {
          if (!i.live || i.delay > 0.5) continue;
          const d = Math.hypot(i.x - p.x, i.z - p.z);
          if (i.z > p.z - 2 && d < best && Math.abs(i.x - world.pathCenterX(i.z)) < o.herbs) {
            if ((i.kind === 'herb' && vitals.health > vitals.maxHealth - 5) || (i.bored ?? 0) > 150) continue;
            best = d;
            tx = i.x - p.x;
            tz = i.z - p.z;
            i.bored = (i.bored ?? 0) + 1;
          }
        }
      }
      let moving = 1;
      if (o.avoid) {
        for (const h of window.__shikharGameplay.hazards.list) {
          const ahead = h.position.z - p.z;
          if (ahead < -3 || ahead > 14 || h.phase === 'spent') continue;
          h.spotted ??= !h.place.hidden && random() < o.avoid;
          if (!h.spotted) continue;
          if (h.kind === 'crevasse' || h.kind === 'thinIce') {
            // Round the end that is nearer to the trail.
            const c = world.pathCenterX(h.position.z);
            const s = h.position.x > c ? -1 : 1;
            tx = h.position.x + s * (h.place.size + 1.6) - p.x;
            tz = Math.max(1.5, ahead);
          } else if (h.kind === 'rockfall' && h.phase !== 'idle' && ahead > 5 && ahead < 12) moving = 0;
        }
      }
      const running = window.__shikharGameplay.pieces.current;
      let rush = false;
      let busy = false;
      if (running !== piece) {
        piece = running;
        follows = random() < (o.react ?? 0.85);
      }
      if (piece && follows && piece.time > 0.7) {
        const { kind, safeZ, safeX, z: start } = piece.plan;
        const c = world.pathCenterX(p.z);
        busy = true;
        if (kind === 'avalancheChase') {
          rush = true;
          if (!piece.passed) {
            // Round a rock of the world by the gap under the flags, then in behind it.
            const round = piece.plan.natural && p.z < safeZ + 2;
            tx = safeX - (round ? piece.plan.side * 3.4 : 0) - p.x;
            tz = (round ? Math.max(2.5, safeZ - p.z) : safeZ + 4.5 - p.z);
            if (!round && tz < 1 && Math.abs(tx) < 2) moving = 0;
          }
        } else if (kind === 'stampede') {
          // Off the trail, to the nearer side.
          const s = p.x >= c ? 1 : -1;
          tx = c + s * 9 - p.x;
          tz = 0.4;
          if (Math.abs(p.x - c) > 8) moving = 0;
        } else if (kind === 'bridgeCollapse') rush = true;
        else if (kind === 'rockslide') {
          for (const lane of piece.lanes) {
            const ahead = lane.z - p.z;
            if (ahead < 1.5 || ahead > 4.5) continue;
            // Wait at the line while a boulder is on its way down this lane and close.
            if (piece.rocks.some((b) => b.on && Math.abs(b.z - lane.z) < 1 && (b.x - c) * piece.plan.side > -2 && (b.x - c) * piece.plan.side < 13)) moving = 0;
          }
        } else if (kind === 'iceBreakup') {
          for (const g of piece.gaps) if (g - p.z > 0.9 && g - p.z < 1.7) input.press('jump');
        } else if (kind === 'blizzardFront' && piece.inside) {
          let best = null;
          for (const r of piece.rocks) if (!best || Math.abs(r.z - p.z) < Math.abs(best.z - p.z)) best = r;
          tx = best.x - p.x;
          tz = best.z - p.z;
          if (Math.hypot(tx, tz) < best.r + 1.6) moving = 0;
          busy = false;
        }
      }
      if (o.fight && !busy && !crossing && foe && foe.alerted && foe.distance < 7 && foe.kind !== 'yak') {
        tx = foe.position.x - p.x;
        tz = foe.position.z - p.z;
        if (foe.distance < 1.6) moving = 0.15;
        if (foe.distance < 2.7 && strike <= 0 && vitals.stamina > 12) {
          input.press('attack');
          strike = 0.5;
        }
      }
      const guard = creatures.list().find((c) => c.boss);
      if (guard && world.bounds.maxZ - p.z < 24) {
        tx = guard.position.x - p.x;
        tz = guard.position.z - p.z;
        if (guard.distance < 1.9) moving = 0.15;
        if (guard.distance < 3 && strike <= 0) {
          input.press('attack');
          strike = 0.5;
        }
      }
      if (threat && o.dodge) {
        if (threat.attackSeq * 1000 + threat.id !== seen) {
          seen = threat.attackSeq * 1000 + threat.id;
          willDodge = random() < o.dodge;
        }
        // A leap is dodged where it lands, everything else as the blow starts.
        const travel = threat.attack?.travel ?? 0;
        const left = threat.stateSpan - threat.stateTime + (threat.state === 'travel' ? 0 : travel > 0.5 ? travel : travel * 0.5);
        if (willDodge && left < 0.2) {
          const s = (threat.id % 2) * 2 - 1;
          const ax = p.x - threat.position.x, az = p.z - threat.position.z;
          bot.push(ax * 0.5 + az * s, az * 0.5 - ax * s);
          input.press('dodge');
          willDodge = false;
          bot.frames(1);
          continue;
        }
      }
      if (o.tools && frame % 15 === 0) {
        if (vitals.warmth < 45 || vitals.health < 45) input.press('tea');
        const crowd = creatures.list().filter((c) => c.alerted && c.distance < 10 && !c.boss).length;
        if (crowd >= 2 && vitals.health < 50) input.press('flare');
        const wraith = creatures.list().some((c) => c.kind === 'wraith' && c.distance < 18);
        if (gameplay.run.tools.lantern > 0 && wraith !== gameplay.run.lanternOn) input.press('lantern');
        input.press('interact');
      }
      input.setSprint(rush || o.sprint === true && (input.sprint ? vitals.stamina > 25 : vitals.stamina > 75) && !(foe && foe.alerted && foe.distance < 8 && o.fight));
      // Something in the way: try one side, then the other, then a hop.
      if (p.z > bestZ + 0.5) {
        bestZ = p.z;
        since = 0;
      } else since++;
      if (since === 90 && !(foe && foe.alerted)) {
        stuck.push({ z: +p.z.toFixed(1), u: +(p.x - world.pathCenterX(p.z)).toFixed(1), y: +p.y.toFixed(1), state: player.state });
      }
      if (since > 90 && since % 60 === 31) {
        side = side > 0 ? -1 : 1;
        sideTime = 30;
        input.press('jump');
      }
      if (sideTime-- > 0) tx += side * 6;
      bot.push(tx, tz, moving);
      bot.frames(1);
      if (o.sample && p.z >= nextSample) {
        nextSample = p.z + o.sample;
        samples.push({
          z: +p.z.toFixed(1), u: +(p.x - world.pathCenterX(p.z)).toFixed(2), air: +(p.y - world.heightAt(p.x, p.z)).toFixed(2),
          state: player.state, depth: +world.waterDepthAt(p.x, p.z).toFixed(2), hp: Math.round(vitals.health), warm: Math.round(vitals.warmth),
          stamina: Math.round(vitals.stamina), t: Math.round(gameplay.run.elapsed),
        });
      }
    }
    input.setMove(0, 0);
    input.setSprint(false);
    const run = gameplay.run;
    return { frames: frame, z: +player.position.z.toFixed(1), elapsed: run && +run.elapsed.toFixed(1), hp: vitals.health, warm: vitals.warmth, stones: run?.stones, kills: run?.kills, stuck, samples };
  };
})();
