/**
 * The whole game, played by two (or more) pages of one headless Chromium over real WebRTC data
 * channels that meet through BroadcastChannel. Nothing leaves this computer.
 *
 *   node scripts/coop-test.mjs                 the story below, about three minutes
 *   node scripts/coop-test.mjs --players 4     measures what four players send and what it costs (--measure: with two)
 *   node scripts/coop-test.mjs --host-lost     the host's page is closed in the middle of a run
 *   ... --quality medium                       another tier (default low)
 *
 * The story: both set off on the same mountain; the host walks and the guest sees it; wolves go for
 * the guest and only the guest is hurt; the guest strikes back; the guest falls and the host helps
 * them up; rocks set off by one fall for both; both are down and the run ends for both.
 * Pictures of both pages go to shots/coop-*.png and together to shots/coop-sheet.png.
 *
 * Pages are stepped at 30 frames a second in real time and only draw when a picture is taken,
 * because drawing in software would be too slow for the network's clock.
 */
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const players = Number(opt('players', 2));
const quality = opt('quality', 'low');
const seed = 20260;
mkdirSync('shots', { recursive: true });

const checks = [];
const check = (name, good, detail = '') => {
  checks.push(!!good);
  console.log(`${good ? 'ok  ' : 'FAIL'} ${name}${detail !== '' ? `  (${detail})` : ''}`);
  return good;
};
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const server = await createServer({ server: { port: 5700 + Math.floor(Math.random() * 90), host: '127.0.0.1', hmr: false, watch: null }, logLevel: 'error' });
await server.listen();
const base = `http://127.0.0.1:${server.httpServer.address().port}/`;
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
const requests = [];
context.on('request', (r) => {
  if (!r.url().startsWith(base) && !/^(data|blob):/.test(r.url())) requests.push(r.url());
});

async function openPage(role) {
  const page = await context.newPage();
  page.setDefaultTimeout(240_000);
  page.problems = [];
  page.on('console', (m) => m.type() === 'error' && page.problems.push(m.text()));
  page.on('pageerror', (e) => page.problems.push(`pageerror: ${e.message}`));
  await page.addInitScript({ path: resolve(here, 'playtest-bot.js') });
  await page.goto(`${base}?coop=${role}&room=TEST01&party=${players}&autostart=route1&seed=${seed}&mute=1&quality=${quality}`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__shikhar && !document.getElementById('boot-splash'), null, { polling: 200 });
  await page.evaluate(() => {
    // As in the real game, the frames behind the loading screen are drawn: they warm everything up.
    window.__timer = setInterval(() => {
      const { flow, coop } = __shikhar;
      __bot.draw = flow.state === 'run' && !!coop && !coop.live;
      __bot.frames(1);
      __bot.draw = false;
    }, 33);
  });
  return page;
}

/** Waits until an expression is true in the page. */
const until = async (page, condition, ms = 60_000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await page.evaluate(`!!(${condition})`)) return true;
    await wait(80);
  }
  return false;
};
const both = (fn, arg) => Promise.all(pages.map((p) => p.evaluate(fn, arg)));
const pictures = [];
async function shoot(name) {
  for (const [i, page] of pages.slice(0, 2).entries()) {
    await page.evaluate(() => {
      __bot.draw = true;
      __bot.frames(2);
      __bot.draw = false;
    });
    const path = `shots/coop-${name}-${i === 0 ? 'host' : 'guest'}.png`;
    await page.screenshot({ path });
    pictures.push({ path, label: `${name} · ${i === 0 ? 'host' : 'guest'}` });
  }
}
const pages = [];

try {
  pages.push(await openPage('host'));
  while (pages.length < players) pages.push(await openPage('join'));
  const [host, guest] = pages;
  const started = (await Promise.all(pages.map((p) => until(p, '__shikhar.coop?.live', 240_000)))).every(Boolean);
  check('everyone is on the mountain', started, started ? '' : JSON.stringify(await both(() => [__shikhar.flow.state, __shikhar.net?.party?.state])));
  if (!started) throw new Error('no run');

  const ground = await both(() => {
    const { world, gameplay } = __shikhar;
    const heights = [];
    for (let z = 10; z < gameplay.run.plan.length; z += 23) heights.push(world.heightAt(world.pathCenterX(z) + 3, z));
    return { heights, parts: gameplay.layoutParts(), seed: gameplay.run.plan.seed };
  });
  const apart = Math.max(...ground[0].heights.map((h, i) => Math.abs(h - ground[1].heights[i])));
  check('the same mountain', ground[0].seed === ground[1].seed && apart < 1e-6 && ground[0].parts.join() === ground[1].parts.join(), `${ground[0].heights.length} heights, ${ground[0].parts.length} parts`);

  if (players > 2 || args.includes('--measure')) await measure();
  else if (args.includes('--host-lost')) await hostLost(host, guest);
  else await story(host, guest);

  check('nothing was asked of the internet', requests.length === 0, requests.slice(0, 3).join(' '));
  const problems = pages.flatMap((p) => p.problems);
  check('no errors in any page', problems.length === 0, problems.slice(0, 4).join(' | '));
} catch (error) {
  check('the test ran to its end', false, error.stack);
  console.log(pages.map((p) => p.problems.slice(0, 5)));
} finally {
  await browser.close();
  await server.close();
}
console.log(`${checks.filter(Boolean).length} of ${checks.length} checks passed`);
process.exit(checks.every(Boolean) ? 0 : 1);

/** Holds the stick of a page in a direction of the world. */
function steer(page, dx, dz, amount = 1) {
  return page.evaluate(([x, z, a]) => {
    clearInterval(window.__steer);
    if (a > 0) window.__steer = setInterval(() => __bot.push(x, z, a), 33);
    else __shikhar.input.setMove(0, 0);
  }, [dx, dz, amount]);
}

async function story(host, guest) {
  await wait(700);
  await shoot('1-start');
  const shaders = () => both(() => Math.max(...__shikhar.render.renderer.info.programs.map((p) => p.id)));
  const warmed = await shaders();
  const before = await guest.evaluate(() => ({ z: __shikhar.net.party.heroes[0].z, fresh: __shikhar.net.party.heroes[0].fresh }));
  await steer(host, 0, 1);
  await wait(2500);
  const clips = await guest.evaluate(() => __shikhar.net.party.heroes[0].state);
  const seen = await guest.evaluate(() => {
    const figure = __shikhar.render.scene.children.find((o) => o.name.startsWith('teammate:'));
    const v = __shikhar.net.party.heroes[0];
    return { z: v.z, figure: figure.position.z, off: figure.position.y - __shikhar.world.heightAt(figure.position.x, figure.position.z), shown: figure.visible };
  });
  await shoot('2-walk');
  await steer(host, 0, 1, 0);
  const real = await host.evaluate(() => __shikhar.player.position.z);
  check('the guest sees the host walk', before.fresh && seen.z > before.z + 5 && Math.abs(seen.figure - seen.z) < 0.01 && /walk|sprint/.test(clips), `from ${before.z.toFixed(1)} to ${seen.z.toFixed(1)}, ${clips}; the host is at ${real.toFixed(1)}`);
  check('the figure stands on the ground', seen.shown && Math.abs(seen.off) < 0.05, `${seen.off.toFixed(3)} m`);

  // Side by side further on, and a pack is let loose next to the guest.
  await Promise.all([host.evaluate(() => __bot.teleport(44, -7)), guest.evaluate(() => __bot.teleport(44, 5))]);
  await wait(900);
  await host.evaluate(() => {
    const { world, creatures, player } = __shikhar;
    for (const dx of [1, -1]) {
      const at = player.position.clone();
      at.set(world.pathCenterX(50) + 6 + dx, 0, 51);
      creatures.spawn('wolf', at, { difficulty: 0.3 });
    }
  });
  const hurt = await until(guest, "__bot.log.some((e) => e.type === 'damage' && e.source === 'wolf')", 25_000);
  const list = await both(() => __shikhar.creatures.list().map((c) => ({ id: c.id, kind: c.kind, x: c.position.x, z: c.position.z, health: c.health, target: c.target })).sort((a, b) => a.id - b.id));
  const far = Math.max(0, ...list[0].map((c) => {
    const twin = list[1].find((o) => o.id === c.id);
    return twin && twin.kind === c.kind ? Math.hypot(twin.x - c.x, twin.z - c.z) : 99;
  }));
  check('the same creatures in the same places', list[0].length > 0 && list[0].length === list[1].length && far < 3, `${list[0].length} creatures, at most ${far.toFixed(2)} m apart while running`);
  check('the wolves went for the guest', hurt && list[0].some((c) => c.target === 1), JSON.stringify(list[0].map((c) => c.target)));
  await shoot('3-wolves');
  const healths = await both(() => ({ own: __shikhar.vitals.health / __shikhar.vitals.maxHealth, other: __shikhar.net.party.heroes[0].health, blows: __bot.log.filter((e) => e.type === 'damage').map((e) => e.source).join() }));
  check('only the guest is hurt, on both pages', healths[1].own < 1 && healths[0].own === 1 && healths[0].other < 1 && healths[1].other === 1, JSON.stringify(healths));

  // The guest strikes back until the pack is gone.
  await guest.evaluate(() => {
    window.__fight = setInterval(() => {
      const { creatures, player, input } = __shikhar;
      __shikhar.vitals.health = Math.max(__shikhar.vitals.health, 60);
      __shikhar.vitals.stamina = 100;
      const c = [...creatures.list()].sort((a, b) => a.position.distanceTo(player.position) - b.position.distanceTo(player.position))[0];
      if (!c) return input.setMove(0, 0);
      const d = c.position.distanceTo(player.position);
      if (d > 1.6) __bot.push(c.position.x - player.position.x, c.position.z - player.position.z);
      else input.setMove(0, 0);
      if (d < 2.6) input.press('attack');
    }, 60);
  });
  const swung = await until(host, "__shikhar.net.party.heroes[0].state === 'attack'", 20_000);
  await shoot('4-strike');
  const cleared = await until(host, '__shikhar.creatures.list().length === 0', 60_000);
  await guest.evaluate(() => {
    clearInterval(window.__fight);
    __shikhar.input.setMove(0, 0);
  });
  await wait(600);
  const kills = await both(() => ({ kills: __shikhar.gameplay.run.kills, left: __shikhar.creatures.list().length, ids: __bot.log.filter((e) => e.type === 'killed').length }));
  check('the guest brings them down for both', swung && cleared && kills[1].kills === 2 && kills[0].kills === 0 && kills[1].left === 0 && kills[0].ids === 2, JSON.stringify(kills));

  // A ping, a pause screen that stops nothing, and a phone that goes silent for a while.
  await host.evaluate(() => __shikharCoop.ping('danger', __shikhar.player.position.x + 2, __shikhar.player.position.z + 4));
  const heard = await until(guest, '__shikharCoop.signs.pinging > 0', 3_000);
  check('a ping is seen by the other', heard);
  await host.evaluate(() => __shikhar.flow.pause());
  const t0 = await host.evaluate(() => __shikhar.gameplay.run.elapsed);
  await wait(1000);
  const t1 = await host.evaluate(() => __shikhar.gameplay.run.elapsed);
  await host.evaluate(() => __shikhar.flow.resume());
  check('the pause screen stops nothing', t1 > t0 + 0.5, `${(t1 - t0).toFixed(1)} s went by`);
  await guest.evaluate(() => clearInterval(window.__timer));
  const silent = await until(host, '!__shikhar.net.party.heroes[0]?.fresh', 8_000);
  await wait(3000);
  await guest.evaluate(() => void (window.__timer = setInterval(() => __bot.frames(1), 33)));
  const back = await until(host, '__shikhar.net.party.heroes[0]?.fresh && __shikhar.coop.heroes.length === 1', 10_000);
  check('a player who goes silent for a while comes back', silent && back);

  // The guest falls.
  await Promise.all([host.evaluate(() => __bot.teleport(44, -4)), guest.evaluate(() => __bot.teleport(44, 1))]);
  await wait(500);
  await guest.evaluate(() => __shikhar.gameplay.damagePlayer(999, 'fall'));
  const fell = await until(host, '__shikhar.net.party.heroes[0].down', 5_000);
  await wait(1500);
  const lying = await both(() => ({ down: __shikhar.gameplay.run.down, state: __shikhar.flow.state }));
  check('the guest is down and the run goes on', fell && lying[1].down && !lying[0].down && lying.every((l) => l.state === 'run'), JSON.stringify(lying));
  await shoot('5-down');
  const spot = await host.evaluate(() => __shikhar.net.party.heroes[0].z);
  await host.evaluate((z) => {
    const v = __shikhar.net.party.heroes[0];
    __bot.teleport(z, v.x - __shikhar.world.pathCenterX(z) - 1.1);
  }, spot);
  await until(guest, '__shikhar.net.party.ownRevive > 0.4', 8_000);
  await shoot('6-reviving');
  const up = await until(guest, '!__shikhar.gameplay.run.down', 8_000);
  const after = await guest.evaluate(() => __shikhar.vitals.health / __shikhar.vitals.maxHealth);
  check('the host helps them up', up && Math.abs(after - 0.4) < 0.02, `${Math.round(after * 100)}% health`);
  await wait(1400);
  await shoot('7-up');
  check('and the host sees them stand', await until(host, '!__shikhar.net.party.heroes[0].down', 3_000));

  // One obstacle that moves for everyone.
  const index = await guest.evaluate(() => __shikharGameplay.hazards.list.findIndex((h) => h.kind === 'rockfall' || h.kind === 'avalanche'));
  if (index >= 0) {
    await both(() => (__shikhar.vitals.health = 100));
    const z = await guest.evaluate((i) => __shikharGameplay.hazards.list[i].place.z, index);
    await host.evaluate((at) => __bot.teleport(at - 45), z);
    await guest.evaluate((at) => __bot.teleport(at - 4), z);
    const fired = await until(host, `__shikharGameplay.hazards.list[${index}].phase !== 'idle'`, 6_000);
    await wait(1700);
    const rocks = await both((i) => {
      const h = __shikharGameplay.hazards.list[i];
      return { kind: h.kind, phase: h.phase, time: h.time, first: h.boulders ? [h.boulders[0].x, h.boulders[0].z] : [0, 0] };
    }, index);
    const gap = Math.hypot(rocks[0].first[0] - rocks[1].first[0], rocks[0].first[1] - rocks[1].first[1]);
    check('what the guest sets off falls on both pages', fired && Math.abs(rocks[0].time - rocks[1].time) < 0.5 && gap < 4, `${rocks[0].kind}, ${Math.abs(rocks[0].time - rocks[1].time).toFixed(2)} s and ${gap.toFixed(1)} m apart`);
  }

  // A set piece, begun by the guest who is ahead.
  const piece = await host.evaluate(() => __shikharGameplay.layout.setPieces.findIndex((p) => p.kind !== 'bridgeCollapse'));
  if (piece >= 0) {
    const z = await host.evaluate((i) => __shikharGameplay.layout.setPieces[i].z, piece);
    await host.evaluate((at) => __bot.teleport(at - 9), z);
    await guest.evaluate((at) => __bot.teleport(at + 1), z);
    const on = await Promise.all(pages.map((p) => until(p, '__shikharGameplay.pieces.current', 6_000)));
    const kinds = await both(() => __shikharGameplay.pieces.current?.plan.kind);
    check('a set piece begins for both', on.every(Boolean) && kinds[0] === kinds[1], kinds.join());
    await wait(2500);
    await shoot('8-setpiece');
  }

  const cost = await both(() => ({ ...__shikhar.net.party.stats, coop: __shikhar.perf.sample.modules.coop }));
  console.log('     traffic now', JSON.stringify(cost));

  check('no shader was made during play', JSON.stringify(await shaders()) === JSON.stringify(warmed), warmed.join());

  // Everyone falls.
  await both(() => __shikhar.gameplay.damagePlayer(9999, 'fall'));
  const ended = await Promise.all(pages.map((p) => until(p, "__shikhar.flow.state === 'runOver' && __shikhar.flow.runOverPhase === 'results'", 20_000)));
  const results = await both(() => __shikhar.flow.lastCoop);
  check('the run ends for both', ended.every(Boolean) && results.every((r) => r?.end === 'allDown') && JSON.stringify(results[0].members) === JSON.stringify(results[1].members), JSON.stringify(results[1]));
  await wait(1200);
  await shoot('9-results');

  // And the same party again.
  await host.evaluate(() => __shikhar.flow.retry());
  await guest.evaluate(() => __shikhar.flow.retry());
  const lobby = (await Promise.all(pages.map((p) => until(p, "__shikhar.flow.state === 'camp' && __shikhar.net.party?.state.phase === 'lobby' && __shikhar.coop === null", 30_000)))).every(Boolean);
  check('back at camp the party is in its lobby again', lobby, JSON.stringify(await both(() => [__shikhar.flow.state, __shikhar.net.party?.state.phase])));

  // A second run with the same party, up to the shrine: the guest is there first and waits for the host.
  await until(host, '__shikhar.net.party.state.members.every((m) => m.ready)', 10_000);
  await host.evaluate(() => __shikhar.net.party.start());
  const again = (await Promise.all(pages.map((p) => until(p, '__shikhar.coop?.live', 120_000)))).every(Boolean);
  check('they set off again together', again);
  await both(() => {
    setInterval(() => (__shikhar.vitals.health = 100), 50);
    __bot.teleport(__shikhar.gameplay.run.plan.length - 30);
  });
  await wait(600);
  const keeper = await until(guest, '__shikhar.creatures.list().some((c) => c.boss)', 15_000);
  await wait(3000);
  await shoot('10-yeti');
  // The guest brings the keeper of the pass down, blow by blow, over the network.
  await guest.evaluate(() => {
    window.__boss = setInterval(() => {
      const { creatures, player, vitals } = __shikhar;
      vitals.health = 100;
      const c = creatures.list().find((o) => o.boss);
      if (!c) return;
      const way = c.position.clone().sub(player.position).setY(0);
      if (way.length() > 3.5) __bot.teleport(c.position.z - 2.5, c.position.x - __shikhar.world.pathCenterX(c.position.z - 2.5));
      else creatures.damageInArc(player.position, way.normalize(), 5, 2, 60);
    }, 400);
  });
  const beaten = await until(host, "__bot.log.some((e) => e.type === 'killed' && e.kind === 'yeti')", 60_000);
  await guest.evaluate(() => clearInterval(window.__boss));
  check('the guest beats the yeti for both', keeper && beaten && (await until(guest, "__bot.log.some((e) => e.type === 'killed' && e.kind === 'yeti')", 5_000)));
  await wait(6000);
  await guest.evaluate(() => __bot.teleport(__shikhar.gameplay.run.plan.length - 1.2, -4));
  await wait(1500);
  const early = await both(() => __shikhar.net.party.state.phase);
  await host.evaluate(() => __bot.teleport(__shikhar.gameplay.run.plan.length - 1.2, 4));
  await wait(900);
  await shoot('11-shrine');
  const top = (await Promise.all(pages.map((p) => until(p, "__shikhar.flow.runOverPhase === 'results' && __shikhar.flow.lastCoop?.end === 'summit'", 30_000)))).every(Boolean);
  check('both reach the shrine, and only together', early.every((e) => e === 'run') && top, `${early}; ${JSON.stringify(await guest.evaluate(() => __shikhar.flow.lastCoop))}`);
  const own = await both(() => {
    const { stones, kills, distance, outcome } = __shikhar.flow.lastResult;
    return { stones, kills, distance: Math.round(distance), outcome };
  });
  check('each has results of their own', own.every((r) => r.outcome === 'summit') && own[0].kills === 0 && own[1].kills === 1 && own[1].stones > own[0].stones, JSON.stringify(own));
  await wait(2500);
  await shoot('12-summit-results');
  await sheet();

  // The host leaves through the menu: everyone keeps what they found.
  const setOff = async () => {
    await host.evaluate(() => __shikhar.flow.retry());
    await guest.evaluate(() => __shikhar.flow.retry());
    await until(host, "__shikhar.flow.state === 'camp' && __shikhar.net.party.state.members.every((m) => m.ready)", 30_000);
    await host.evaluate(() => __shikhar.net.party.start());
    return (await Promise.all(pages.map((p) => until(p, '__shikhar.coop?.live', 120_000)))).every(Boolean);
  };
  const third = await setOff();
  await host.evaluate(() => void (__shikhar.flow.pause(), __shikhar.flow.abandonRun()));
  const over = (await Promise.all(pages.map((p) => until(p, "__shikhar.flow.runOverPhase === 'results' && __shikhar.flow.lastCoop?.end === 'hostEnded'", 20_000)))).every(Boolean);
  check('when the host ends the run it ends for everyone', third && over);

  // A guest leaves: the host plays on.
  const fourth = await setOff();
  await guest.evaluate(() => void (__shikhar.flow.pause(), __shikhar.flow.abandonRun()));
  const gone = await until(guest, "__shikhar.flow.state === 'camp' && !__shikhar.coop && !__shikhar.net.party", 15_000);
  await wait(1500);
  const alone = await host.evaluate(() => [__shikhar.flow.state, __shikhar.coop?.live, __shikhar.coop?.heroes.length]);
  check('when a guest leaves, the host plays on', fourth && gone && alone.join() === 'run,true,0', alone.join());
  // And a run of one's own afterwards is an ordinary one.
  await guest.evaluate(() => void __shikhar.flow.startRun('route1', { seed: 7 }));
  const solo = await until(guest, "__shikhar.flow.state === 'run' && __shikhar.gameplay.run?.elapsed > 0.5", 60_000);
  const plain = await guest.evaluate(() => [__shikhar.coop, __shikhar.render.scene.children.filter((o) => o.name.startsWith('teammate:')).length, __shikhar.gameplay.canRevive()]);
  check('a run alone afterwards has nothing of the party in it', solo && plain[0] === null && plain[1] === 0, JSON.stringify(plain));
}

/** Its own story, because the host's page is closed for good. */
async function hostLost(host, guest) {
  await host.close();
  const over = await until(guest, "__shikhar.flow.runOverPhase === 'results' && __shikhar.flow.lastCoop?.end === 'hostLost'", 60_000);
  check("when the host's game is gone the guest gets their results", over, JSON.stringify(await guest.evaluate(() => [__shikhar.flow.state, __shikhar.flow.lastCoop, __shikhar.flow.lastResult?.outcome])));
  pages.shift();
}

async function measure() {
  await both(() => __shikhar.save.data.settings);
  await Promise.all(pages.map((p, i) => p.evaluate((k) => __bot.teleport(44, k * 2 - 3), i)));
  await pages[0].evaluate(() => {
    const { world, creatures, player } = __shikhar;
    for (let i = 0; i < 10; i++) {
      const at = player.position.clone();
      creatures.spawn('wolf', at.set(world.pathCenterX(80) + (i % 5) * 3 - 6, 0, 80 + i), { difficulty: 0.3 });
    }
  });
  for (const p of pages) await p.evaluate(() => setInterval(() => (__shikhar.vitals.health = 100), 100));
  for (const p of pages) await steer(p, 1, 0, 0.4);
  await wait(6000);
  const taken = [];
  for (let i = 0; i < 5; i++) {
    taken.push(await both(() => ({ out: __shikhar.net.party.stats.bytesOutPerSecond, in: __shikhar.net.party.stats.bytesInPerSecond, coop: __shikhar.perf.sample.modules.coop, creatures: __shikhar.perf.sample.modules.creatures, n: __shikhar.creatures.list().length })));
    await wait(1000);
  }
  for (let i = 0; i < pages.length; i++) {
    const mean = (key) => taken.reduce((a, t) => a + (t[i][key] ?? 0), 0) / taken.length;
    console.log(`     player ${i}: out ${(mean('out') / 1000).toFixed(1)} kB/s, in ${(mean('in') / 1000).toFixed(1)} kB/s, co-op code ${mean('coop').toFixed(2)} ms a frame, creatures ${mean('creatures').toFixed(2)} ms, ${mean('n')} creatures`);
  }
  await wait(500);
  await shoot('four');
  const drawn = [];
  for (const withMates of [true, false]) {
    drawn.push(await pages[0].evaluate((on) => {
      const mates = __shikhar.render.scene.children.filter((o) => o.name.startsWith('teammate:'));
      const draw = __shikhar.render.renderer;
      // The session shows them anew every frame, so they are emptied rather than hidden.
      const kept = mates.map((m) => [m, m.scale.x]);
      if (!on) for (const m of mates) m.layers.mask = 0, m.traverse((o) => (o.userData.mask = o.layers.mask, o.layers.mask = 0));
      __bot.draw = true;
      __bot.frames(2);
      __bot.draw = false;
      if (!on) for (const m of mates) m.traverse((o) => (o.layers.mask = 1));
      const { drawCalls, triangles } = __shikhar.render.getStats();
      return { mates: kept.length, drawCalls, triangles, programs: draw.info.programs.length };
    }, withMates));
  }
  console.log(`     drawn on the host's page with everyone in view: ${JSON.stringify(drawn[0])}; without the other heroes: ${JSON.stringify(drawn[1])}`);
}

/** All pictures on one sheet, the host on the left and the guest on the right. */
async function sheet() {
  const page = await browser.newPage({ viewport: { width: 1240, height: Math.ceil(pictures.length / 2) * 310 } });
  const cells = pictures.map((p) => `<figure><img src="data:image/png;base64,${readFileSync(p.path).toString('base64')}"><figcaption>${p.label}</figcaption></figure>`).join('');
  await page.setContent(`<style>body{margin:0;background:#111;display:grid;grid-template-columns:1fr 1fr;gap:6px;font:14px sans-serif;color:#fff}figure{margin:0}img{width:100%;display:block}</style>${cells}`);
  await page.screenshot({ path: 'shots/coop-sheet.png', fullPage: true });
}
