import { describe, expect, it } from 'vitest';
import { DangerBook, MAX_DANGERS } from '../../src/map/dangers';
import { clockText, isReached, metresTo, nextCheckpoint, readRoute, shownMetres } from '../../src/map/route';
import { Team, cssColour, initialOf } from '../../src/map/team';
import { HIDDEN, HUNTING, KNOWN, MAX_THREATS, STRIKING, THREAT_RADIUS, ThreatBook } from '../../src/map/threats';
import { mapStrings } from '../../src/map/strings';
import { creature, plan } from './fakes';

describe('which creatures are shown', () => {
  it('never gives away an ambush', () => {
    const book = new ThreatBook();
    const list = [creature(1, 'leopard', 3, 8), creature(2, 'guardian', -4, 5), creature(3, 'wolf', 0, 20), creature(4, 'yeti', 0, 30, { boss: true })];
    book.update(list, 0, 0, 1);
    expect(book.count).toBe(0);
    expect(book.worst).toBe(HIDDEN);
  });

  it('shows one as soon as it is after the hero', () => {
    const book = new ThreatBook();
    const cat = creature(1, 'leopard', 3, 8);
    cat.alerted = true;
    book.update([cat], 0, 0, 1);
    expect(book.marks[0]).toMatchObject({ level: HUNTING, x: 3, z: 8 });
    expect(book.worst).toBe(HUNTING);
  });

  it('forgets what hides again, but keeps a bear that has been seen', () => {
    const book = new ThreatBook();
    const cat = creature(1, 'leopard', 3, 8);
    const bear = creature(2, 'bear', 10, 8);
    cat.alerted = bear.alerted = true;
    book.update([cat, bear], 0, 0, 1);
    cat.alerted = bear.alerted = false;
    book.update([cat, bear], 0, 0, 3);
    expect(book.count).toBe(2);
    expect(book.worst).toBe(KNOWN);
    book.update([cat, bear], 0, 0, 30);
    expect(book.count).toBe(1);
    expect(book.marks[0].x).toBe(10);
  });

  it('marks a bear that has only noticed the hero, from the event', () => {
    const book = new ThreatBook();
    const list = [creature(5, 'bear', 10, 8), creature(6, 'bear', 40, 8)];
    book.noticed(list, 'bear', 10, 8, 1);
    book.update(list, 0, 0, 1);
    expect(book.count).toBe(1);
    expect(book.marks[0]).toMatchObject({ level: KNOWN, x: 10 });
  });

  it('shows a strike while it lasts', () => {
    const book = new ThreatBook();
    const wolf = creature(1, 'wolf', 3, 3);
    wolf.alerted = true;
    book.strikes([wolf], 'wolf', 3, 3, 5);
    book.update([wolf], 0, 0, 5.2);
    expect(book.worst).toBe(STRIKING);
    book.update([wolf], 0, 0, 8);
    expect(book.worst).toBe(HUNTING);
  });

  it('leaves out the dead and the distant, and forgets everything for a new run', () => {
    const book = new ThreatBook();
    const list = [creature(1, 'wolf', 0, THREAT_RADIUS + 1), creature(2, 'wolf', 0, 5, { health: 0 })];
    for (const c of list) c.alerted = true;
    book.update(list, 0, 0, 1);
    expect(book.count).toBe(0);
    const bear = creature(1, 'bear', 1, 1);
    book.noticed([bear], 'bear', 1, 1, 1);
    book.reset();
    book.update([bear], 0, 0, 1);
    expect(book.count).toBe(0);
  });

  it('gives hunters the room when there are more than it can mark', () => {
    const book = new ThreatBook();
    const list = Array.from({ length: MAX_THREATS }, (_, i) => creature(i + 1, 'bear', i, 5));
    for (const c of list) book.noticed([c], 'bear', c.position.x, 5, 1);
    const wolf = creature(99, 'wolf', 50, 5);
    wolf.alerted = true;
    book.update([...list, wolf], 0, 0, 1);
    expect(book.count).toBe(MAX_THREATS);
    expect(book.marks.some((m) => m.level === HUNTING)).toBe(true);
  });
});

describe('dangers', () => {
  it('marks a place once and forgets loose ones first', () => {
    const book = new DangerBook();
    book.add('avalancheChase', true, 0, 0);
    book.add('rockfall', false, 0, 100);
    book.add('rockfall', false, 3, 102);
    book.add('riverCurrent', false, 0, 300);
    expect(book.marks.length).toBe(2);
    for (let i = 0; i < 60; i++) book.add('crevasse', false, 0, 200 + i * 20);
    expect(book.marks.length).toBe(MAX_DANGERS);
    expect(book.marks[0].kind).toBe('avalancheChase');
  });
});

describe('checkpoints and distances', () => {
  const feature = (kind: 'river' | 'bridge' | 'shrine' | 'cliff' | 'gate', z: number, x = 0) => ({ kind, position: { x, z }, radius: 5 });
  const route = readRoute(plan('route1'), [feature('shrine', 1187, 4), feature('river', 110), feature('river', 290), feature('bridge', 291), feature('cliff', 50), feature('gate', 392)], (z) => z / 100);

  it('has one at every stage boundary and the shrine at the end', () => {
    expect(route.checkpoints.map((c) => [c.z, c.final])).toEqual([[400, false], [800, false], [1187, true]]);
    expect(route.checkpoints[0].x).toBe(4);
    expect(route.boss.z).toBeLessThan(1187);
  });

  it('tells a ford from a bridge and leaves out what is no landmark', () => {
    expect(route.landmarks.map((l) => l.kind)).toEqual(['ford', 'bridge']);
  });

  it('works without a shrine', () => {
    const bare = readRoute(plan('route1'), [], () => 0);
    expect(bare.checkpoints[2]).toMatchObject({ z: 1190, final: true });
  });

  it('counts down to the next one', () => {
    expect(nextCheckpoint(route.checkpoints, 0)).toBe(0);
    expect(nextCheckpoint(route.checkpoints, 7)).toBe(2);
    expect(isReached(0, 1, false)).toBe(true);
    expect(isReached(1, 1, false)).toBe(false);
    expect(isReached(2, 2, true)).toBe(true);
    expect(metresTo(400, 399.2)).toBe(1);
    expect(metresTo(400, 420)).toBe(0);
    expect(shownMetres(141)).toBe(145);
    expect(shownMetres(37)).toBe(37);
    expect(clockText(125.9)).toBe('2:05');
  });
});

describe('teammates', () => {
  it('copies values, so the caller may reuse its objects', () => {
    const team = new Team();
    const mate = { id: 1, name: 'asha', colour: 0x3fa7ff, x: 1, z: 2, facing: 0, downed: false };
    team.set([mate]);
    mate.x = 50;
    expect(team.mates[0]).toMatchObject({ x: 1, z: 2, initial: 'A', colour: '#3fa7ff' });
    const { look } = team.mates[0];
    mate.downed = true;
    team.set([mate]);
    expect(team.mates[0].downed).toBe(true);
    // Position and state need no new picture; a name does.
    expect(team.mates[0].look).toBe(look);
    mate.name = 'Binod';
    team.set([mate]);
    expect(team.mates[0].look).toBe(look + 1);
    team.set([]);
    expect(team.count).toBe(0);
  });

  it('takes the first letter as a reader sees it', () => {
    expect(initialOf('  lhamo')).toBe('L');
    expect(initialOf('बिनोद')).toBe('बि');
    expect(initialOf('')).toBe('?');
    expect(cssColour(0xff)).toBe('#0000ff');
  });
});

it('has every string in both languages', () => {
  const en = mapStrings('en');
  const hi = mapStrings('hi');
  for (const key of Object.keys(en)) {
    expect(en[key]).toBeTruthy();
    expect(hi[key]).toMatch(/[\u0900-\u097f]/);
  }
});
