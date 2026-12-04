// Door clock log (format door-log v1): matching taps to jumps by time and the exit difference shown to the judge.
// Campeonato Argentino 5.7: the platform only shows and flags; it never sets an exit penalty.
import { describe, expect, test } from 'vitest';
import { eventStandings } from '../lib/standings/views';
import { judgingOf, parseEventSettings } from '../lib/events/settings';
import type { JumpRecord } from '../lib/engine';
import { DoorLogError, exitPenaltiesOf, fmtDiff, matchDoorLog, mergePasses, parseDoorLog, toReview, type DoorExit, type DoorPass } from '../lib/door/log';

const T0 = Date.UTC(2026, 11, 4, 18, 0, 0); // pass over the point (ms)
const ex = (n: number, tZero: number | null, tTap: number, extra: Partial<DoorExit> = {}): DoorExit => ({
  n, tZero, tTap, diffS: tZero == null ? null : Math.round((tTap - tZero) / 100) / 10, targetS: 15, gsMs: 40, gsFromGps: true, gpsOn: true, voided: false, ...extra,
});
const pass = (exits: DoorExit[], id = 'p1', point = true): DoorPass => ({
  id, start: T0 - 60000, end: T0 + 120000, app: 'door-v23', cfg: { gapM: 600, point: point ? { lat: -33.06, lon: -60.62 } : null, gsKt: 80, marginS: 5 }, exits,
});
const jump = (key: string, tExitMs: number | null) => ({ key, tExit: tExitMs == null ? null : tExitMs / 1000 });

describe('reading the exported log', () => {
  test('accepts door-log v1 and rejects anything else with a message for the user', () => {
    const p = pass([ex(1, T0, T0 + 1000)]);
    expect(parseDoorLog(JSON.stringify({ format: 'door-log', version: 1, exported: T0, passes: [p] }))).toEqual([p]);
    expect(() => parseDoorLog('no')).toThrow(DoorLogError);
    expect(() => parseDoorLog(JSON.stringify({ format: 'otro', version: 1, passes: [p] }))).toThrow(/door-log/);
    expect(() => parseDoorLog(JSON.stringify({ format: 'door-log', version: 2, passes: [p] }))).toThrow(/Versión/);
    expect(() => parseDoorLog(JSON.stringify({ format: 'door-log', version: 1, passes: [{ ...p, exits: [{ n: 1 }] }] }))).toThrow(/pasada 1/);
  });

  test('the same pass exported twice counts once (the later upload wins)', () => {
    const a = pass([ex(1, T0, T0 + 1000)]), b = pass([ex(1, T0, T0 + 1000), ex(2, T0 + 16000, T0 + 17000)]);
    expect(mergePasses([[a], [b]])).toEqual([b]);
  });
});

describe('matching taps to jumps', () => {
  test('each tap goes to the jump with the nearest GPS exit within ±10 s; the difference is the clock\'s (tap − 0)', () => {
    const taps = [ex(1, T0, T0 + 2000), ex(2, T0 + 17000, T0 + 15000), ex(3, T0 + 30000, T0 + 36500)];
    const m = matchDoorLog([pass(taps)], [jump('a', T0 + 1200), jump('b', T0 + 15400), jump('c', T0 + 41000), jump('other-day', T0 - 86400000)]);
    expect([...m.byJump.keys()].sort()).toEqual(['a', 'b', 'c']);
    expect(m.byJump.get('a')).toMatchObject({ n: 1, diffS: 2, fromGps: false, tapVsGpsS: 0.8 });
    expect(m.byJump.get('b')).toMatchObject({ n: 2, diffS: -2, tZero: T0 + 17000 });
    expect(m.byJump.get('c')).toMatchObject({ n: 3, diffS: 6.5, tapVsGpsS: -4.5 }); // tap 4.5 s before the GPS: informative warning (> 3 s)
    expect(toReview(m.byJump.get('c'), 5)).toBe(true);
    expect(toReview(m.byJump.get('a'), 5)).toBe(false);
    expect(m.tapsWithoutJump).toEqual([]);
    expect(m.jumpsWithoutTap).toEqual([]);
  });

  test('respects the order of the pass: a tap never takes a jump earlier than the previous tap\'s', () => {
    // Tap 2 is nearer to jump x (already taken by tap 1) and could reach y, earlier than x: it must take z.
    const taps = [ex(1, T0, T0 + 1000), ex(2, T0 + 16000, T0 + 4000)];
    const m = matchDoorLog([pass(taps)], [jump('y', T0 - 3000), jump('x', T0 + 1000), jump('z', T0 + 9000)]);
    expect(m.byJump.get('x')?.n).toBe(1);
    expect(m.byJump.get('z')?.n).toBe(2);
    expect(m.byJump.get('y')?.fromGps).toBe(true); // in the pass, without a tap
  });

  test('outside ±10 s there is no match: the tap shows without a jump', () => {
    const m = matchDoorLog([pass([ex(1, T0, T0 + 1000)])], [jump('far', T0 + 12000)]);
    expect(m.tapsWithoutJump.map((t) => t.exit.n)).toEqual([1]);
    expect(m.byJump.get('far')).toMatchObject({ fromGps: true, n: null });
  });

  test('voided taps are ignored', () => {
    const taps = [ex(1, T0, T0 + 1000), ex(2, T0 + 16000, T0 + 2000, { voided: true }), ex(2, T0 + 16000, T0 + 16500)];
    const m = matchDoorLog([pass(taps)], [jump('a', T0 + 1000), jump('b', T0 + 2100), jump('c', T0 + 16000)]);
    expect(m.byJump.get('a')?.n).toBe(1);
    expect(m.byJump.get('c')).toMatchObject({ n: 2, diffS: 0.5 });
    // b was near the voided tap only: it stays without a tap.
    expect(m.byJump.get('b')?.fromGps).toBe(true);
    expect(m.tapsWithoutJump).toEqual([]);
  });
});

describe('jump without a tap: difference from the GPS exit', () => {
  test('against the 0 the clock had then: last valid tap + its target', () => {
    const m = matchDoorLog([pass([ex(1, T0, T0 + 1000)])], [jump('a', T0 + 1000), jump('b', T0 + 23000)]);
    expect(m.jumpsWithoutTap).toEqual(['b']);
    expect(m.byJump.get('b')).toMatchObject({ fromGps: true, tTap: null, tZero: T0 + 16000, diffS: 7, tapVsGpsS: null });
  });

  test('before any tap, against the 0 of exit 1 (pass over the point); without a point, no 0', () => {
    const withPoint = matchDoorLog([pass([ex(1, T0, T0 + 30000)])], [jump('first', T0 + 2000), jump('a', T0 + 30000)]);
    expect(withPoint.byJump.get('first')).toMatchObject({ fromGps: true, tZero: T0, diffS: 2 });
    const noPoint = matchDoorLog([pass([ex(1, null, T0 + 30000)], 'p2', false)], [jump('first', T0 + 2000), jump('a', T0 + 30000)]);
    expect(noPoint.byJump.get('first')).toMatchObject({ fromGps: true, tZero: null, diffS: null });
    expect(fmtDiff(noPoint.byJump.get('first')!.diffS)).toBe('sin 0');
  });

  test('jumps outside every pass are not listed', () => {
    const m = matchDoorLog([pass([ex(1, T0, T0 + 1000)])], [jump('a', T0 + 1000), jump('later', T0 + 3600000), jump('no-time', null)]);
    expect(m.jumpsWithoutTap).toEqual([]);
    expect(m.byJump.has('later')).toBe(false);
  });
});

describe('never an automatic penalty', () => {
  test('matching changes no jump and returns no penalty; the standings stay the same', () => {
    const J = (p: string, t: number, exitPen?: number): JumpRecord => ({ pilotId: p, task: 'time', round: 1, ok: true, time: 60, distance: 0, speed: 0, tExit: t / 1000, ...(exitPen ? { exitPen } : {}) });
    const jumps = [J('a', T0 + 1000), J('b', T0 + 30000), J('c', T0 + 60000)];
    const before = JSON.parse(JSON.stringify(jumps));
    const standingsBefore = eventStandings({ tiebreak: null }, jumps).jumps.map((j) => j._pen);
    // b exits 14 s late and c without a tap: far beyond any margin.
    const m = matchDoorLog([pass([ex(1, T0, T0 + 1000), ex(2, T0 + 16000, T0 + 30000)])], jumps.map((j) => ({ key: j.pilotId, tExit: j.tExit })));
    expect(toReview(m.byJump.get('b'), 5)).toBe(true);
    expect(jumps).toEqual(before);
    for (const d of m.byJump.values()) expect(Object.keys(d).some((k) => /pen/i.test(k))).toBe(false);
    expect(eventStandings({ tiebreak: null }, jumps).jumps.map((j) => j._pen)).toEqual(standingsBefore);
    expect(standingsBefore).toEqual([0, 0, 0]);
  });

  test('the count of exit penalties only reads the judge\'s own decisions on other jumps', () => {
    const js = [
      { pilotId: 'a', task: 'time', round: 1, exitPen: 50 }, { pilotId: 'a', task: 'speed', round: 1, exitPen: 0 },
      { pilotId: 'a', task: 'distance', round: 1 }, { pilotId: 'b', task: 'time', round: 1, exitPen: 100 },
    ];
    expect(exitPenaltiesOf(js, { pilotId: 'a', task: 'distance', round: 1 })).toBe(1);
    expect(exitPenaltiesOf(js, { pilotId: 'a', task: 'time', round: 1 })).toBe(0); // its own decision does not count
  });
});

test('the event margin: 5 s by default, stored only when it differs, 0–60 s', () => {
  const base = { name: 'X', elev: '26' };
  expect(parseEventSettings(base).judging).not.toHaveProperty('doorMarginS');
  expect(judgingOf(parseEventSettings(base).judging).doorMarginS).toBe(5);
  expect(judgingOf(parseEventSettings({ ...base, doorMargin: '3,5' }).judging).doorMarginS).toBe(3.5);
  expect(() => parseEventSettings({ ...base, doorMargin: '90' })).toThrow(/entre 0 y 60/);
});
