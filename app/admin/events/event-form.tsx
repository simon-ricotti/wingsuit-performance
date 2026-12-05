'use client';
import { useActionState, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { saveEvent } from './actions';
import { DOOR_LABELS, JUDGING_PROFILES, PROFILE_EVENT, metresToFeet, parseRefs, toMetres, type EventFormValues, type Judging } from '@/lib/events/settings';
import type { RefPoint } from '@/lib/engine';
import { SatMap } from '@/app/ui/sat-map';
import { PLAN_KEY } from '@/app/jump-run/planner';
import type { JumpRun } from '@/lib/data/rows';
import type { FormState } from '@/lib/admin/write';

const ALT_FIELDS = ['elev', 'top', 'bottom', 'exitMin', 'exitMax'] as const;

export function EventForm({ initial, jumps }: { initial: EventFormValues; jumps: number }) {
  const [state, action, pending] = useActionState<FormState, FormData>(saveEvent, {});
  const [units, setUnits] = useState(initial.units);
  const [alts, setAlts] = useState(() => Object.fromEntries(ALT_FIELDS.map((k) => [k, initial[k]])) as Record<(typeof ALT_FIELDS)[number], string>);
  const [judging, setJudging] = useState<Judging>(initial.judging);
  const [rounds, setRounds] = useState(initial.rounds);
  const [minHz, setMinHz] = useState(initial.minHz);
  const [doorMargin, setDoorMargin] = useState(String(initial.judging.doorMarginS).replace('.', ','));
  const [refsText, setRefsText] = useState(initial.refs);
  const lockedRefs = initial.refs.split('\n').filter((l) => l.trim()).length; // saved points (locked when there are jumps)
  const [jumpRun, setJumpRun] = useState(initial.jumpRun);
  const [laneWidth, setLaneWidth] = useState(initial.laneWidth);
  const laneM = Number(laneWidth) >= 100 ? Number(laneWidth) : 600; // for the map while it is being typed
  // The list is the source of truth; while a line is half typed the map keeps the last valid points.
  const lastRefs = useRef<RefPoint[]>([]);
  const mapRefs = useMemo(() => { try { lastRefs.current = parseRefs(refsText); } catch { /* keep last */ } return lastRefs.current; }, [refsText]);
  const fromMap = (r: RefPoint[]) => setRefsText(r.map((x) => `${x.name}, ${x.lat}, ${x.lon}`).join('\n'));
  const u = units === 'ft' ? 'ft' : 'm';
  // The last plan from /jump-run in this browser, if any.
  const [fit, setFit] = useState(0); // reframe the map after bringing the plan in
  const [plan, setPlan] = useState<{ jumpRun: JumpRun | null; refs: RefPoint[] } | null>(null);
  useEffect(() => { try { const p = JSON.parse(localStorage.getItem(PLAN_KEY) ?? 'null'); if (p?.jumpRun) setPlan(p); } catch { /* none */ } }, []);

  // Switching units converts the typed altitudes, as the previous platform does.
  function changeUnits(next: 'm' | 'ft') {
    setAlts((a) => Object.fromEntries(ALT_FIELDS.map((k) => {
      const v = parseFloat(a[k].replace(',', '.'));
      if (!isFinite(v)) return [k, a[k]];
      const m = toMetres(v, units === 'ft');
      return [k, String(next === 'ft' ? metresToFeet(m) : m)];
    })) as typeof alts);
    setUnits(next);
  }

  function changeProfile(p: Judging['profile']) {
    if (p === 'custom') { setJudging((j) => ({ ...j, profile: p })); return; }
    const { label: _l, ...pj } = JUDGING_PROFILES[p];
    setJudging((j) => ({ ...j, ...pj, profile: p }));
    if ('doorMarginS' in pj) setDoorMargin(String(pj.doorMarginS));
    // The profile also fills these event fields; they can be changed afterwards.
    const ev = PROFILE_EVENT[p];
    if (ev) { setMinHz(String(ev.minHz)); setRounds(String(ev.rounds)); }
  }
  // Changing a field makes it "Personalizado", unless the values match a profile again (then that profile).
  const setJ = <K extends keyof Judging>(k: K, v: Judging[K]) => setJudging((j) => {
    const next = { ...j, [k]: v };
    const keys = ['reviews', 'door', 'gpsRule', 'exitRule', 'female', 'teams'] as const;
    const match = (Object.keys(JUDGING_PROFILES) as (keyof typeof JUDGING_PROFILES)[]).find((p) => keys.every((x) => JUDGING_PROFILES[p][x] === next[x]));
    return { ...next, profile: match ?? 'custom' };
  });

  const alt = (k: (typeof ALT_FIELDS)[number], label: string) => (
    <label className="field">{label} ({u}{k === 'elev' ? ' sobre el nivel del mar' : ' AGL'})
      <input name={k} inputMode="decimal" value={alts[k]} onChange={(e) => setAlts({ ...alts, [k]: e.target.value })}
        required={k === 'elev'} />
    </label>
  );

  return (
    <form action={action} className="stack">
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      <div className="grid">
        <label className="field">Nombre<input name="name" defaultValue={initial.name} required /></label>
        <label className="field">Fecha<input name="date" type="date" defaultValue={initial.date} /></label>
        <label className="field">Zona de salto<input name="dz" defaultValue={initial.dz} placeholder="AVA, Alvear" /></label>
        <label className="field">Modo
          <select name="mode" defaultValue={initial.mode}>
            <option value="free">Libre: se carga cualquier salto</option>
            <option value="competition">Competencia: rondas fijas de 3 tareas</option>
          </select>
        </label>
        <label className="field">Rondas (modo competencia)<input name="rounds" inputMode="numeric" value={rounds} onChange={(e) => setRounds(e.target.value)} /></label>
        <Select name="pilotUploads" label="Carga de saltos por los pilotos" initial={initial.pilotUploads ? '1' : '0'}
          options={[['0', 'Solo jueces y organizador'], ['1', 'Cada piloto puede cargar los suyos']]} />
      </div>

      <h2>Puntaje</h2>
      {jumps > 0 && (
        <p className="note">La jornada tiene {jumps} saltos: si cambiás la elevación, la ventana, la salida, el carril o la separación,
          al guardar se recalculan todos con los ajustes nuevos (queda en el historial).</p>
      )}
      <div className="grid">
        <label className="field">Unidad de las alturas
          <select name="units" value={units} onChange={(e) => changeUnits(e.target.value as 'm' | 'ft')}>
            <option value="m">Metros</option>
            <option value="ft">Pies</option>
          </select>
        </label>
        {alt('elev', 'Elevación del DZ')}
        {alt('top', 'Ventana: límite superior')}
        {alt('bottom', 'Ventana: límite inferior')}
        {alt('exitMin', 'Salida mínima')}
        {alt('exitMax', 'Salida máxima')}
        <Select name="lane" label="Carril designado" initial={initial.lane ? '1' : '0'}
          options={[['1', 'Aplicar penalidades de carril'], ['0', 'No evaluar carril']]} />
        <label className="field">Ancho del carril (m, FAI: 600)
          <input name="laneWidth" inputMode="numeric" value={laneWidth} onChange={(e) => setLaneWidth(e.target.value)} />
        </label>
        <label className="field">GPS mínimo (Hz, FAI 3.1.1: 5)
          <input name="minHz" inputMode="decimal" value={minHz} onChange={(e) => setMinHz(e.target.value)} />
        </label>
        <Select name="sepCheck" label="Separación entre competidores" initial={initial.sepCheck ? '1' : '0'}
          options={[['1', 'Cero si pasan a menos de 150 m'], ['0', 'No evaluar']]} />
      </div>
      <label className="field">Puntos de referencia en tierra, uno por línea: nombre, latitud, longitud
        <textarea name="refs" rows={3} value={refsText} onChange={(e) => setRefsText(e.target.value)} placeholder="Norte, -33.0124, -60.6400" />
      </label>
      <input type="hidden" name="jumpRun" value={jumpRun ? [jumpRun.a.lat, jumpRun.a.lon, jumpRun.b.lat, jumpRun.b.lon].join(',') : ''} />
      <div className="row">
        {plan && <button type="button" className="secondary" onClick={() => { setJumpRun(plan.jumpRun); setFit((f) => f + 1); }}>Usar la pasada del planificador</button>}
        {plan && plan.refs.length > 0 && jumps === 0 && <button type="button" className="secondary" onClick={() => { fromMap(plan.refs); setFit((f) => f + 1); }}>Usar sus {plan.refs.length} puntos</button>}
        <Link href="/jump-run" className="small">Calcular la pasada con el viento</Link>
      </div>
      {jumps > 0 && lockedRefs > 0 && <p className="note">Con saltos cargados, los {lockedRefs} puntos que ya están no se pueden mover, quitar ni cambiar de orden: cada salto se puntuó contra el suyo (FAI 5.5.5: los puntos se anuncian antes de la competencia). Si cambia el viento, mové la pasada o agregá puntos nuevos al final; el nombre sí se puede cambiar.</p>}
      <SatMap refs={mapRefs} onRefsChange={fromMap} jumpRun={jumpRun} onJumpRunChange={setJumpRun} laneWidth={laneM} fitKey={String(fit)} lockedRefs={jumps > 0 ? lockedRefs : 0} />
      <p className="sub small">La pasada es solo para planificar: no cambia el puntaje. Las franjas celestes muestran un carril aproximado de {laneM} m desde cada salida a su punto (la salida 1 al punto 1, la 2 al 2, y así); el carril real de cada salto empieza al inicio de la validación (FAI 2.2).</p>
      <p className="sub small">Las penalidades de carril son las de la FAI (5.6.2), medidas desde el borde del carril: hasta 150 m afuera −10 %, de 150 a 300 m −20 % y más de 300 m −50 %. Con un carril de {laneM} m: sin penalidad hasta {laneM / 2} m del eje, −10 % hasta {laneM / 2 + 150} m, −20 % hasta {laneM / 2 + 300} m y −50 % más allá.</p>
      <p className="sub small">La elevación del DZ define la altura sobre el suelo (FAI 2.1 y 2.2). Los valores por defecto son los del reglamento
        FAI 2026. La unidad elegida se usa para cargar y mostrar las alturas de esta jornada; los resultados siguen en segundos, metros y km/h.</p>

      <h2>Juzgamiento</h2>
      <div className="grid">
        <label className="field">Perfil
          <select name="profile" value={judging.profile} onChange={(e) => changeProfile(e.target.value as Judging['profile'])}>
            <option value="arg">{JUDGING_PROFILES.arg.label}</option>
            <option value="fai">{JUDGING_PROFILES.fai.label}</option>
            <option value="ca">{JUDGING_PROFILES.ca.label}</option>
            <option value="custom">Personalizado</option>
          </select>
        </label>
        <label className="field">Revisiones para validar un salto
          <select name="reviews" value={judging.reviews} onChange={(e) => setJ('reviews', +e.target.value as 1 | 2)}>
            <option value="1">Una (un juez)</option>
            <option value="2">Dos (dos jueces, como FAI 7.1.2)</option>
          </select>
        </label>
        <label className="field">Control de salidas
          <select name="door" value={judging.door} onChange={(e) => setJ('door', e.target.value as Judging['door'])}>
            {Object.entries(DOOR_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="field">Margen del reloj de puerta (s)
          <input name="doorMargin" inputMode="decimal" value={doorMargin} onChange={(e) => setDoorMargin(e.target.value)} />
          <small className="muted">En el registro del reloj se marcan «a revisar» las salidas que se corren más que esto. Solo señala: no penaliza.</small>
        </label>
        <label className="field">GPS por debajo del mínimo o SEP de 10 m o más
          <select name="gpsRule" value={judging.gpsRule} onChange={(e) => setJ('gpsRule', e.target.value as Judging['gpsRule'])}>
            <option value="rejump">El juez decide: validar o re-salto (FAI)</option>
            <option value="warn">Solo aviso, se puntúa igual</option>
          </select>
        </label>
        <label className="field">Salida fuera del rango permitido
          <select name="exitRule" value={judging.exitRule} onChange={(e) => setJ('exitRule', e.target.value as Judging['exitRule'])}>
            <option value="rejump">El juez decide: validar o re-salto (FAI)</option>
            <option value="warn">Solo aviso, se puntúa igual</option>
          </select>
        </label>
      </div>

      <h2>Clasificaciones</h2>
      <p className="sub small">La general y la de cada tarea se muestran siempre. Las que apagues no aparecen en los resultados, el acta ni la planilla.</p>
      <div className="grid">
        <label className="chk"><input type="checkbox" name="female" value="1" checked={judging.female} onChange={(e) => setJ('female', e.target.checked)} /> Clasificación femenina</label>
        <label className="chk"><input type="checkbox" name="teams" value="1" checked={judging.teams} onChange={(e) => setJ('teams', e.target.checked)} /> Clasificación por equipos</label>
        {judging.teams
          ? <label className="field">Integrantes por equipo (FAI 8.4: 3)<input name="teamSize" inputMode="numeric" defaultValue={initial.teamSize} /></label>
          : <input type="hidden" name="teamSize" value={initial.teamSize} />}
      </div>

      {state.error && <p className="error">{state.error}</p>}
      {state.saved && !pending && <p className="ok">Cambios guardados{state.rescored ? ` y ${state.rescored} saltos recalculados` : ''}.</p>}
      <div className="row"><button type="submit" disabled={pending}>{pending ? 'Guardando…' : initial.id ? 'Guardar cambios' : 'Crear jornada'}</button></div>
    </form>
  );
}

function Select({ name, label, initial, options }: { name: string; label: string; initial: string; options: [string, string][] }) {
  return (
    <label className="field">{label}
      <select name={name} defaultValue={initial}>
        {options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
      </select>
    </label>
  );
}
