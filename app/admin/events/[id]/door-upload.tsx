'use client';
import { useActionState } from 'react';
import type { FormState } from '@/lib/admin/write';
import { uploadDoorLog } from './actions';

export function DoorUpload({ event }: { event: string }) {
  const [state, action, pending] = useActionState<FormState, FormData>(uploadDoorLog, {});
  return (
    <form action={action} className="row">
      <input type="hidden" name="event" value={event} />
      <label className="field">Registro exportado del reloj (.json)
        <input name="file" type="file" accept=".json,application/json" required disabled={pending} />
      </label>
      <button type="submit" disabled={pending}>{pending ? 'Cargando…' : 'Cargar el registro'}</button>
      <span aria-live="polite">
        {state.error && <span className="error small">{state.error}</span>}
        {state.saved && !pending && <span className="ok small">Registro cargado.</span>}
      </span>
    </form>
  );
}
