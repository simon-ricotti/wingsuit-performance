// Door clock log (public/door, format "door-log" v1): reading it and matching each tap to a jump by time.
// Only an aid for the judge (Campeonato Argentino 5.7): nothing here scores or penalizes. The exit penalty stays a
// judge decision (exitPen), typed by hand.
// Times: the log uses ms epoch (phone clock); jumps use tExit in UNIX seconds (GPS time).

export interface DoorExit {
  n: number; tZero: number | null; tTap: number; diffS: number | null; targetS: number;
  gsMs: number; gsFromGps: boolean; gpsOn: boolean; voided: boolean;
}
export interface DoorPass {
  id: string; start: number; end: number | null; app?: string;
  cfg: { gapM: number; point: { lat: number; lon: number } | null; gsKt: number; marginS: number };
  exits: DoorExit[];
}

export class DoorLogError extends Error {}

const isNum = (v: unknown): v is number => typeof v === 'number' && isFinite(v);
const numOrNull = (v: unknown) => v === null || isNum(v);

/** Validates an exported log and returns its passes. Throws DoorLogError with a message for the user (Spanish). */
export function parseDoorLog(text: string): DoorPass[] {
  let o: { format?: unknown; version?: unknown; passes?: unknown };
  try { o = JSON.parse(text); } catch { throw new DoorLogError('El archivo no es un JSON válido.'); }
  if (!o || o.format !== 'door-log') throw new DoorLogError('No es un registro del reloj de puerta (falta format: "door-log").');
  if (o.version !== 1) throw new DoorLogError(`Versión de registro no soportada (${String(o.version)}): actualizá la plataforma.`);
  if (!Array.isArray(o.passes) || !o.passes.length) throw new DoorLogError('El registro no trae pasadas.');
  return o.passes.map((p: DoorPass, i: number) => {
    const bad = () => { throw new DoorLogError(`La pasada ${i + 1} del registro está incompleta o dañada.`); };
    if (!p || typeof p.id !== 'string' || !isNum(p.start) || !numOrNull(p.end) || !p.cfg || !Array.isArray(p.exits)) bad();
    const exits = p.exits.map((e) => {
      if (!e || !isNum(e.n) || !numOrNull(e.tZero) || !isNum(e.tTap) || !numOrNull(e.diffS) || !isNum(e.targetS)) bad();
      return { n: e.n, tZero: e.tZero, tTap: e.tTap, diffS: e.diffS, targetS: e.targetS, gsMs: +e.gsMs || 0,
        gsFromGps: !!e.gsFromGps, gpsOn: !!e.gpsOn, voided: !!e.voided };
    });
    return { id: p.id, start: p.start, end: p.end ?? null, app: p.app, exits,
      cfg: { gapM: +p.cfg.gapM || 0, point: p.cfg.point ?? null, gsKt: +p.cfg.gsKt || 0, marginS: isNum(p.cfg.marginS) ? p.cfg.marginS : 5 } };
  });
}

/** Passes of several uploaded logs (oldest upload first). The same pass exported twice counts once: the later upload wins. */
export function mergePasses(logs: DoorPass[][]): DoorPass[] {
  const byId = new Map<string, DoorPass>();
  for (const l of logs) for (const p of l) byId.set(p.id, p);
  return [...byId.values()].sort((a, b) => a.start - b.start);
}

export interface JumpTime { key: string; tExit: number | null | undefined }

/** What the judge sees for one jump. diffS: + late, − early, against the 0 of the clock. */
export interface JumpDoor {
  passId: string;
  n: number | null;        // exit number on the clock (null: no tap)
  tZero: number | null;    // ms
  tTap: number | null;     // ms
  tExit: number;           // ms (GPS)
  diffS: number | null;    // tap − 0 (from the clock); without a tap, tExit − 0
  fromGps: boolean;        // true: no tap, the difference comes from the GPS exit
  tapVsGpsS: number | null; // tap − tExit (the jump-pilot's tap can be late)
}

export interface DoorMatch {
  byJump: Map<string, JumpDoor>;
  tapsWithoutJump: { passId: string; exit: DoorExit }[];
  jumpsWithoutTap: string[];
}

export const MATCH_WINDOW_S = 10;
export const TAP_GPS_WARN_S = 3;
const r1 = (s: number) => Math.round(s * 10) / 10;

/**
 * Each tap (voided ones ignored) goes to the jump of the event with the nearest tExit within ±10 s, in the order of the
 * pass (a tap never takes a jump earlier than the previous tap's). A jump without a tap that exited during a pass gets
 * the difference from its GPS exit, against the 0 the clock had then. Never decides a penalty.
 */
export function matchDoorLog(passes: DoorPass[], jumps: JumpTime[], windowS = MATCH_WINDOW_S): DoorMatch {
  const timed = jumps.filter((j) => isNum(j.tExit)).map((j) => ({ key: j.key, t: (j.tExit as number) * 1000 }));
  const used = new Set<string>(), byJump = new Map<string, JumpDoor>(), tapsWithoutJump: DoorMatch['tapsWithoutJump'] = [];

  for (const p of passes) {
    let last = -Infinity;
    for (const e of p.exits.filter((x) => !x.voided).sort((a, b) => a.tTap - b.tTap)) {
      let best: { key: string; t: number } | null = null;
      for (const j of timed) {
        if (used.has(j.key) || j.t <= last || Math.abs(j.t - e.tTap) > windowS * 1000) continue;
        if (!best || Math.abs(j.t - e.tTap) < Math.abs(best.t - e.tTap)) best = j;
      }
      if (!best) { tapsWithoutJump.push({ passId: p.id, exit: e }); continue; }
      used.add(best.key); last = best.t;
      byJump.set(best.key, { passId: p.id, n: e.n, tZero: e.tZero, tTap: e.tTap, tExit: best.t, diffS: e.diffS, fromGps: false, tapVsGpsS: r1((e.tTap - best.t) / 1000) });
    }
  }

  // Jumps without a tap: only those that exited during a pass (from its start to its end, or to a minute after the last tap).
  const jumpsWithoutTap: string[] = [];
  for (const j of timed) {
    if (used.has(j.key)) continue;
    const p = passes.find((x) => {
      const lastTap = Math.max(x.start, ...x.exits.map((e) => e.tTap));
      return j.t >= x.start && j.t <= (x.end ?? lastTap + 60000);
    });
    if (!p) continue;
    jumpsWithoutTap.push(j.key);
    // The 0 then: the last valid tap before it + its target; before any tap, the 0 of exit 1 (the pass over the point).
    const prev = p.exits.filter((e) => !e.voided && e.tTap < j.t).sort((a, b) => b.tTap - a.tTap)[0];
    const tZero = prev ? prev.tTap + prev.targetS * 1000 : p.exits.find((e) => e.n === 1)?.tZero ?? null;
    byJump.set(j.key, { passId: p.id, n: null, tZero, tTap: null, tExit: j.t, diffS: tZero == null ? null : r1((j.t - tZero) / 1000), fromGps: true, tapVsGpsS: null });
  }
  return { byJump, tapsWithoutJump, jumpsWithoutTap };
}

/** Beyond the event's margin: flagged "a revisar" (never a penalty). */
export const toReview = (d: JumpDoor | undefined, marginS: number) => !!d && d.diffS != null && Math.abs(d.diffS) > marginS;

/** "+1,2 s" / "−0,8 s" / "sin 0". */
export const fmtDiff = (s: number | null | undefined) =>
  s == null ? 'sin 0' : `${s > 0 ? '+' : s < 0 ? '−' : ''}${Math.abs(s).toFixed(1).replace('.', ',')} s`;

/** HH:MM:SS,s in Argentina time. */
export function fmtClock(ms: number | null | undefined): string {
  if (ms == null) return '—';
  const t = new Date(ms).toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour12: false });
  return `${t},${Math.floor((((ms % 1000) + 1000) % 1000) / 100)}`;
}

/** Exit penalties the judge already gave this pilot in the event (other jumps), to choose 50 % or 100 % by hand. */
export const exitPenaltiesOf = (jumps: { pilotId: string; task: string; round: number | string; exitPen?: unknown }[], j: { pilotId: string; task: string; round: number | string }) =>
  jumps.filter((x) => x.pilotId === j.pilotId && !(x.task === j.task && +x.round === +j.round) && (+(x.exitPen as number) || 0) > 0).length;
