// "Registro del reloj de salida": the door clock logs of the event, each tap with its jump.
// Campeonato Argentino 5.7: only shows and flags; the exit penalty is the judge's decision in each jump.
import Link from 'next/link';
import type { JumpRecord } from '@/lib/engine';
import { fmtClock, fmtDiff, toReview, TAP_GPS_WARN_S, type DoorMatch, type DoorPass } from '@/lib/door/log';
import { jumpKey, type DoorLogInfo } from '@/lib/door/load';
import { roundLabel, TASK_LABEL } from '@/lib/jumps/score';
import { DoorUpload } from './door-upload';

const day = (ms: number) => new Date(ms).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', dateStyle: 'short', timeStyle: 'short' });

export function DoorLog({ event, logs, passes, match, jumps, name, marginS }: {
  event: string; logs: DoorLogInfo[]; passes: DoorPass[]; match: DoorMatch; jumps: JumpRecord[]; name: (pid: string) => string; marginS: number;
}) {
  const byKey = new Map(jumps.map((j) => [jumpKey(j), j]));
  const jumpLink = (key: string) => {
    const j = byKey.get(key);
    if (!j) return key;
    return <Link href={`/admin/events/${event}/jumps/${key}`}>{name(j.pilotId)}, {TASK_LABEL[j.task as keyof typeof TASK_LABEL]} {roundLabel(+j.round)}</Link>;
  };
  const tapJump = new Map<string, string>(); // passId|n|tTap → jump key
  for (const [key, d] of match.byJump) if (!d.fromGps) tapJump.set(`${d.passId}|${d.n}|${d.tTap}`, key);

  return (
    <section className="stack">
      <h2>Registro del reloj de salida</h2>
      <p className="sub small">El piloto del avión marca cada salida en el reloj de puerta; acá se cruza cada toque con el salto cuya salida por GPS está más cerca (±10 s).
        Diferencia = toque − 0 del reloj (+ tarde, − antes). Se marcan <b>a revisar</b> las que superan {String(marginS).replace('.', ',')} s.
        Es una herramienta más: no aplica ni propone penalidades, y revisarla es opcional.</p>
      <DoorUpload event={event} />
      {logs.length > 0 && (
        <ul className="small">{logs.map((l) => (
          <li key={l.id}>{l.file_name || 'registro'}: {l.passes} pasada{l.passes === 1 ? '' : 's'}, cargado el {day(Date.parse(l.uploaded_at))}{l.uploaded_by_name ? ` por ${l.uploaded_by_name}` : ''} · <span className="mono">{l.sha256.slice(0, 16)}…</span></li>
        ))}</ul>
      )}
      {passes.map((p) => {
        const noTap = match.jumpsWithoutTap.filter((k) => match.byJump.get(k)?.passId === p.id);
        return (
          <div key={p.id} className="stack">
            <h3>Pasada del {day(p.start)}</h3>
            <p className="sub small">Separación {p.cfg.gapM} m · {p.cfg.point ? 'con punto de salida' : 'sin punto: la 1ª salida no tiene 0'} · ground speed cargado {p.cfg.gsKt} kt{p.end ? '' : ' · sin terminar'}</p>
            <div className="scroll-x">
              <table className="standings small">
                <thead><tr><th>Salida</th><th>0 del reloj</th><th>Toque</th><th>Diferencia</th><th className="l">Salto</th><th>Salida GPS</th><th className="l">Nota</th></tr></thead>
                <tbody>
                  {p.exits.map((e) => {
                    const key = e.voided ? undefined : tapJump.get(`${p.id}|${e.n}|${e.tTap}`), d = key ? match.byJump.get(key) : undefined;
                    const review = !e.voided && e.diffS != null && Math.abs(e.diffS) > marginS;
                    return (
                      <tr key={`${e.n}-${e.tTap}`} className={e.voided ? 'muted' : ''}>
                        <td>{e.n}</td><td>{fmtClock(e.tZero)}</td><td>{fmtClock(e.tTap)}</td>
                        <td>{e.voided ? <s>{fmtDiff(e.diffS)}</s> : review ? <span className="pill warn">{fmtDiff(e.diffS)} a revisar</span> : fmtDiff(e.diffS)}</td>
                        <td className="l">{e.voided ? 'toque anulado' : key ? jumpLink(key) : <span className="pill warn">sin salto</span>}</td>
                        <td>{d ? fmtClock(d.tExit) : '—'}</td>
                        <td className="l">{d && d.tapVsGpsS != null && Math.abs(d.tapVsGpsS) > TAP_GPS_WARN_S ? `toque ${fmtDiff(d.tapVsGpsS)} respecto del GPS` : ''}</td>
                      </tr>
                    );
                  })}
                  {noTap.map((k) => {
                    const d = match.byJump.get(k)!;
                    return (
                      <tr key={k}>
                        <td>—</td><td>{fmtClock(d.tZero)}</td><td>—</td>
                        <td>{toReview(d, marginS) ? <span className="pill warn">{fmtDiff(d.diffS)} a revisar</span> : fmtDiff(d.diffS)}</td>
                        <td className="l">{jumpLink(k)}</td><td>{fmtClock(d.tExit)}</td>
                        <td className="l"><span className="pill warn">sin toque</span> diferencia con la salida del GPS</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </section>
  );
}
