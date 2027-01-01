import { describe, expect, it } from 'vitest';
import { AHEAD, HALF_WIDTH, SmallView, StripView, pictureFrame, pictureX, pictureY, smallSize, smallTurn, toEdge, type EdgePoint } from '../../src/map/projection';

const edge = (): EdgePoint => ({ x: 0, y: 0, off: false, angle: 0 });

describe('small map projection', () => {
  const view = new SmallView();
  view.resize(150, 110);

  it('goes to the map and back', () => {
    view.follow(12, 340);
    for (const [x, z] of [[12, 340], [-30, 390], [55, 300]]) {
      expect(view.worldX(view.toX(x))).toBeCloseTo(x, 6);
      expect(view.worldZ(view.toY(z))).toBeCloseTo(z, 6);
    }
  });

  it('puts ahead up and the hero\'s left hand on the left', () => {
    view.follow(0, 100);
    expect(view.toY(150)).toBeLessThan(view.toY(100));
    // Walking towards +Z with Y up, +X is on the left.
    expect(view.toX(20)).toBeLessThan(view.toX(0));
    expect(view.toY(100)).toBe(Math.round(110 * AHEAD));
  });

  it('stops sideways at the edge of the picture and lets the hero move instead', () => {
    view.follow(75, 100);
    expect(view.worldX(0)).toBeLessThanOrEqual(HALF_WIDTH + 1e-6);
    expect(view.toX(75)).toBeLessThan(75);
    expect(view.toX(75)).toBeGreaterThan(0);
  });

  it('never looks beyond the painted picture along a run', () => {
    for (const [vw, vh] of [[844, 390], [640, 360], [1915, 937]]) {
      const { w, h } = smallSize(vw, vh);
      const v = new SmallView();
      v.resize(w, h);
      const f = pictureFrame(1200, 2);
      for (const [x, z] of [[-75, -2], [75, 1200]]) {
        v.follow(x, z);
        expect(pictureX(f, v.worldX(0))).toBeGreaterThanOrEqual(-1e-6);
        expect(pictureX(f, v.worldX(w))).toBeLessThanOrEqual(f.width + 1e-6);
        expect(pictureY(f, v.worldZ(0))).toBeGreaterThanOrEqual(0);
        expect(pictureY(f, v.worldZ(h))).toBeLessThanOrEqual(f.height);
      }
    }
  });

  it('turns the arrow the way the hero turns', () => {
    // Facing +X is facing left: a quarter turn anticlockwise.
    expect(smallTurn(Math.PI / 2)).toBeCloseTo(-Math.PI / 2);
  });

  it('has about the asked size on a phone and stays sensible elsewhere', () => {
    expect(smallSize(844, 390)).toEqual({ w: 150, h: 110 });
    expect(smallSize(1915, 937).h).toBe(210);
    expect(smallSize(500, 200).h).toBe(84);
  });

  it('keeps four stages below the 4096 px limit of weak phones', () => {
    expect(pictureFrame(1600, 2).height).toBeLessThanOrEqual(4096);
  });
});

describe('large map projection', () => {
  const view = new StripView();
  view.setup(800, 170, 1200);

  it('fits the whole route and converts both ways', () => {
    view.fit();
    expect(view.toX(0)).toBeGreaterThanOrEqual(0);
    expect(view.toX(1200)).toBeLessThanOrEqual(800);
    expect(view.worldZ(view.toX(420))).toBeCloseTo(420, 6);
    expect(view.worldX(view.toY(-33))).toBeCloseTo(-33, 6);
    // The small map turned a quarter clockwise: ahead is right, the left hand is up.
    expect(view.toY(20)).toBeLessThan(view.toY(0));
  });

  it('zooms around the finger and within limits', () => {
    view.fit();
    const z = view.worldZ(400);
    view.zoomAt(400, 85, 2);
    expect(view.worldZ(400)).toBeCloseTo(z, 5);
    view.zoomAt(400, 85, 1000);
    expect(view.zoom).toBeCloseTo(view.maxZoom, 5);
    view.zoomAt(400, 85, 1e-6);
    expect(view.zoom).toBeCloseTo(1, 5);
  });

  it('can never be dragged out of sight', () => {
    view.zoomAt(400, 85, 4);
    for (const d of [1e5, -1e5]) {
      view.pan(d, d);
      expect(view.toX(0)).toBeLessThan(400);
      expect(view.toX(1200)).toBeGreaterThan(400);
      expect(view.toY(HALF_WIDTH)).toBeLessThanOrEqual(1e-6);
      expect(view.toY(-HALF_WIDTH)).toBeGreaterThanOrEqual(170 - 1e-6);
    }
  });

  it('centres on the hero', () => {
    view.fit();
    view.centre(5, 600);
    expect(view.toX(600)).toBeCloseTo(400);
    expect(view.zoom).toBeGreaterThan(2);
  });

  it('points right when the hero faces the pass, up when facing +X', () => {
    expect(view.turn(0)).toBeCloseTo(Math.PI / 2);
    expect(view.turn(Math.PI / 2)).toBeCloseTo(0);
  });
});

describe('edge arrows', () => {
  it('leaves what is inside alone', () => {
    const e = toEdge(75, 60, 90, 40, 150, 110, 10, 24, edge());
    expect(e).toMatchObject({ x: 90, y: 40, off: false });
  });

  it('brings the rest to the rim, on the line from the hero', () => {
    for (const [x, y] of [[400, 60], [-300, -200], [75, 900], [80, -500]]) {
      const e = toEdge(75, 60, x, y, 150, 110, 10, 24, edge());
      expect(e.off).toBe(true);
      expect(e.x).toBeGreaterThanOrEqual(10 - 1e-6);
      expect(e.x).toBeLessThanOrEqual(140 + 1e-6);
      expect(e.y).toBeGreaterThanOrEqual(10 - 1e-6);
      expect(e.y).toBeLessThanOrEqual(86 + 1e-6);
      expect(Math.atan2(e.x - 75, -(e.y - 60))).toBeCloseTo(e.angle, 5);
      expect(Math.atan2(x - 75, -(y - 60))).toBeCloseTo(e.angle, 5);
    }
  });
});
