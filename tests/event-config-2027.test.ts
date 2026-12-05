// Event settings for the Campeonato Argentino 2027: minimum GPS rate per event, files without accuracy data in
// competition (3.3), rankings that can be turned off, and the "Campeonato Argentino" judging profile.
import { describe, expect, test } from 'vitest';
import { scoreJump, type JumpRecord, type TrackPoint } from '../lib/engine';
import { eventConfig, invalidInEvent, jumpDoc, NO_ACCURACY } from '../lib/jumps/score';
import { DOOR_LABELS, JUDGING_PROFILES, judgingOf, parseEventSettings, profileDiffs, PROFILE_EVENT } from '../lib/events/settings';
import { eventStandings } from '../lib/standings/views';

/** Synthetic jump over flat ground at sea level: exit at 3300 m, 50 m/s down after 10 s, 40 m/s forward (east). */
function jump(hz: number, withAccuracy = true): TrackPoint[] {
  const pts: TrackPoint[] = [];
  let alt = 3300, x = 0;
  for (let t = -5; t <= 120; t += 1 / hz) {
    const vD = t < 0 ? 0 : Math.min(50, 5 * t), dt = 1 / hz;
    pts.push({ t: 1.8e9 + t, lat: -33, lon: -60.6 + x / 93300, alt, vD, sep: withAccuracy ? 2 : null });
    alt -= vD * dt; x += 40 * dt;
    if (alt < 900) break;
  }
  return pts;
}
const flags = (j: object) => (((j as { flags?: unknown }).flags as { code: string; text: string }[]) ?? []);
const doc = (pts: TrackPoint[], cfg: Parameters<typeof scoreJump>[1]) => jumpDoc(scoreJump(pts, cfg), { pilotId: 'a', task: 'time', round: 1 });

describe('minimum GPS rate per event (3.1.1)', () => {
  const base = { name: 'X', elev: '0' };

  test('5 Hz by default, stored only when it differs (FAI events and backups unchanged), 1–25 Hz', () => {
    expect(parseEventSettings(base).cfg).not.toHaveProperty('minHz');
    expect(parseEventSettings({ ...base, minHz: '5' }).cfg).not.toHaveProperty('minHz');
    expect(parseEventSettings({ ...base, minHz: '4' }).cfg).toMatchObject({ minHz: 4 });
    expect(() => parseEventSettings({ ...base, minHz: '0' })).toThrow(/entre 1 y 25/);
    expect(() => parseEventSettings({ ...base, minHz: '30' })).toThrow(/entre 1 y 25/);
  });

  test('with 4 Hz configured, a 4 Hz file is valid and carries no warning', () => {
    const ev = { cfg: { elev: 0, minHz: 4 } };
    const j = doc(jump(4), eventConfig(ev));
    expect(j.ok).toBe(true);
    expect(flags(j).map((f) => f.code)).not.toContain('hz');
  });

  test('the FAI 5 Hz warning keeps its text; another minimum names the competition, not the FAI', () => {
    const fai = flags(doc(jump(4), { elev: 0 })).find((f) => f.code === 'hz');
    expect(fai?.text).toMatch(/FAI exige al menos 5 Hz/);
    const six = flags(doc(jump(5), { elev: 0, minHz: 6 })).find((f) => f.code === 'hz');
    expect(six?.text).toBe('El GPS registró a 5 Hz; la competencia exige al menos 6 Hz (3.1.1).');
  });

  test('profileDiffs lists it', () => {
    expect(profileDiffs({ cfg: { minHz: 4 }, units: 'm', lane: true, sep_check: true, mode: 'free', rounds: 3, judging: { profile: 'fai' } }))
      .toContain('GPS mínimo 4 Hz (FAI: 5 Hz)');
    expect(profileDiffs({ cfg: {}, units: 'm', lane: true, sep_check: true, mode: 'free', rounds: 3, judging: { profile: 'fai' } }).join()).not.toMatch(/GPS mínimo/);
  });
});

describe('files without accuracy data (3.3)', () => {
  const noAcc = doc(jump(5, false), { elev: 0 });
  const withAcc = doc(jump(5, true), { elev: 0 });

  test('the engine still scores them, with the informative flag', () => {
    expect(noAcc.ok).toBe(true);
    expect(flags(noAcc).map((f) => f.code)).toContain('sin_sep');
  });

  test('in competition they are not valid; in free mode nothing changes', () => {
    expect(invalidInEvent({ mode: 'competition' }, noAcc)).toBe(true);
    expect(invalidInEvent({ mode: 'free' }, noAcc)).toBe(false);
    expect(invalidInEvent({ mode: 'competition' }, withAcc)).toBe(false);
  });

  test('already loaded in a competition event: zero, with the reason the judge sees', () => {
    const js: JumpRecord[] = [{ ...noAcc, pilotId: 'a' }, { ...withAcc, pilotId: 'b' }];
    const comp = eventStandings({ tiebreak: null, mode: 'competition' }, js);
    const a = comp.jumps.find((j) => j.pilotId === 'a')!;
    expect(a.ok).toBe(false);
    expect(a._invalid).toBe(NO_ACCURACY);
    expect(a._penWhy).toContain('Archivo sin dato de precisión: no es válido en competencia (3.3)');
    expect(comp.st.rows.find((r) => r.pilotId === 'a')!.total).toBe(0);
    expect(js[0].ok).toBe(true); // the stored jump is not touched
    const free = eventStandings({ tiebreak: null, mode: 'free' }, js);
    expect(free.jumps.find((j) => j.pilotId === 'a')).toMatchObject({ ok: true });
    expect(free.st.rows.find((r) => r.pilotId === 'a')!.total).toBe(100);
  });
});

describe('rankings that can be turned off', () => {
  const base = { name: 'X', elev: '0' };

  test('on by default in existing events and in the FAI profile; stored only when turned off', () => {
    expect(judgingOf({ profile: 'arg' })).toMatchObject({ female: true, teams: true });
    expect(judgingOf({ profile: 'fai' })).toMatchObject({ female: true, teams: true });
    expect(judgingOf({})).toMatchObject({ female: true, teams: true });
    const on = parseEventSettings({ ...base, female: '1', teams: '1' }).judging;
    expect(on).not.toHaveProperty('female');
    expect(on).not.toHaveProperty('teams');
    const off = parseEventSettings({ ...base, female: '1' }).judging;
    expect(off).toMatchObject({ teams: false });
    expect(judgingOf(off)).toMatchObject({ female: true, teams: false });
  });
});

describe('"Campeonato Argentino" profile', () => {
  test('one review, exit clock, rejump for GPS and exit altitude, 4 Hz, 2 rounds, no female or team ranking, 5 s door margin', () => {
    expect(JUDGING_PROFILES.ca).toMatchObject({ label: 'Campeonato Argentino', reviews: 1, door: 'device', gpsRule: 'rejump', exitRule: 'rejump', female: false, teams: false, doorMarginS: 5 });
    expect(PROFILE_EVENT.ca).toEqual({ minHz: 4, rounds: 2 });
    expect(judgingOf({ profile: 'ca' })).toMatchObject({ reviews: 1, gpsRule: 'rejump', female: false, teams: false, doorMarginS: 5 });
    expect(DOOR_LABELS.device).toBe('Reloj de salida');
  });

  test('what the form sends with the profile is saved as such, and can be changed afterwards', () => {
    const s = parseEventSettings({ name: 'CA 2027', elev: '26', mode: 'competition', rounds: '2', minHz: '4', profile: 'ca', reviews: '1', door: 'device', gpsRule: 'rejump', exitRule: 'rejump' });
    expect(s).toMatchObject({ rounds: 2, cfg: { minHz: 4 }, judging: { profile: 'ca', reviews: 1, door: 'device', gpsRule: 'rejump', exitRule: 'rejump' } });
    expect(judgingOf(s.judging)).toMatchObject({ female: false, teams: false });
    const caWithFemale = parseEventSettings({ name: 'CA 2027', elev: '26', profile: 'ca', female: '1' });
    expect(judgingOf(caWithFemale.judging)).toMatchObject({ profile: 'ca', female: true, teams: false });
    const later = parseEventSettings({ name: 'CA 2027', elev: '26', rounds: '3', profile: 'custom', female: '1' });
    expect(judgingOf(later.judging)).toMatchObject({ female: true, teams: false });
  });
});
