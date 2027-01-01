// Presses the goals, wardrobe and map preview for real and reads what the save and the run got:
//   node tests/ui/goals.mjs
import { open } from '../../scripts/playtest.mjs';
const game = await open({ query: 'debug=1&mute=1&quality=low' });
const { page } = game;
let bad = 0;
const check = (name, ok, more = '') => { if (!ok) bad++; console.log(ok ? 'ok  ' : 'FAIL', name, more); };
const get = (js) => page.evaluate(js);
const tap = async (action) => {
  await get(`(() => { const all = document.querySelectorAll('[data-action="${action}"]'); if (!all.length) throw new Error('no ${action}'); all[all.length - 1].click(); })()`);
  await page.waitForTimeout(400);
};
await get(`(() => { const c = __shikhar, d = c.save.data, day = Math.round(Date.parse(c.progress.today()) / 864e5);
  d.tutorialDone = true; d.stones = 100;
  d.modules.meta = { version: 1, runs: 14, xp: 400000, lastPlayed: day, streak: { count: 4, best: 6, rest: 1, last: day }, life: { runs: 14, distance: 9800, kills: 31, summits: 3 } };
  c.progress.camp(c.progress.today()); return c.flow.toCamp(); })()`);
await page.waitForTimeout(600);
const view = () => get(`(() => { const v = __shikhar.progress.camp(__shikhar.progress.today()); return { missions: v.missions.map((m) => m.claimId + JSON.stringify(m.text)), waiting: v.waiting, can: v.canReroll }; })()`);
await tap('tab-goals');
const first = await view();
await tap('swap-1');
const second = await view();
check('swap changes that one mission, once', first.missions[1] !== second.missions[1] && first.missions[0] === second.missions[0] && !second.can && !(await get(`!!document.querySelector('[data-action^="swap-"]')`)));
await tap('goals-feats');
await tap('claim-all');
const paid = await get('__shikhar.save.data.stones');
check('collecting pays into the save and empties the badge', paid > 100 && (await view()).waiting === 0 && !(await get(`!!document.querySelector('.sk-tab .sk-badge')`)), `100 > ${paid}`);
await tap('tab-climbers');
await tap('wardrobe');
for (const [slot, piece] of [['jacket', 'jacket.glacier'], ['hat', 'hat.red'], ['trail', null]]) {
  await tap(`slot-${slot}`);
  const id = (await get(`!!document.querySelector('[data-action="wear-${piece}"]:not(:disabled)')`)) ? piece : await get(`document.querySelector('.sk-piece:not(:disabled)')?.dataset.action.slice(5)`);
  if (id) await tap(`wear-${id}`);
  check(`wearing ${slot}`, id && (await get(`__shikhar.progress.equipped.${slot}`)) === id && (await get(`__shikhar.save.data.modules.meta.equipped.${slot}`)) === id, id);
}
await get('__bot.frames?.(40)');
await page.screenshot({ path: 'shots/meta-dressed-camp.png' });
await tap('tab-expedition');
await get(`window.asked = []; (() => { const m = __shikhar.map, was = m.preview; m.preview = (r, s) => (asked.push([r, s]), was.call(m, r, s)); })()`);
await tap('route-route1');
if (!(await get('asked.length'))) await tap('route-route1');
const [[route, seed]] = await get('asked');
await tap('preview-set-out');
for (let i = 0; i < 200 && (await get('__shikhar.flow.state')) !== 'run'; i++) await page.waitForTimeout(200);
const plan = await get(`(({ routeId, seed }) => ({ routeId, seed }))(__shikhar.gameplay.run.plan)`);
check('the run is the mountain on the map', plan.routeId === route && plan.seed === seed, JSON.stringify(plan));
await get(`__shikhar.debug.god = true`);
await game.play({ until: 60, frames: 900, sprint: true });
await game.shot('meta-dressed-run', 4);
if (game.problems.length) console.log([...new Set(game.problems)].slice(0, 5));
await game.close();
process.exit(bad ? 1 : 0);
