// Door clock logs of an event, read with the caller's client (staff only, RLS) and matched to its jumps.
import type { SupabaseClient } from '@supabase/supabase-js';
import { matchDoorLog, mergePasses, parseDoorLog, type DoorMatch, type DoorPass } from './log';

export interface DoorLogInfo { id: number; file_name: string; sha256: string; uploaded_by_name: string; uploaded_at: string; passes: number }

export const jumpKey = (j: { pilotId: string; task: string; round: number | string }) => `${j.pilotId}-${j.task}-${j.round}`;

export async function loadDoor(supabase: SupabaseClient, eventId: string, jumps: { pilotId: string; task: string; round: number | string; tExit?: unknown }[]) {
  const { data } = await supabase.from('door_logs').select('id, raw, file_name, sha256, uploaded_by_name, uploaded_at').eq('event_id', eventId).order('id');
  const logs: DoorLogInfo[] = [], all: DoorPass[][] = [];
  for (const r of data ?? []) {
    let passes: DoorPass[] = [];
    try { passes = parseDoorLog(r.raw as string); } catch { /* validated on upload; a damaged one is shown with 0 passes */ }
    all.push(passes);
    logs.push({ id: r.id as number, file_name: r.file_name as string, sha256: r.sha256 as string, uploaded_by_name: r.uploaded_by_name as string, uploaded_at: r.uploaded_at as string, passes: passes.length });
  }
  const passes = mergePasses(all);
  const match: DoorMatch = matchDoorLog(passes, jumps.map((j) => ({ key: jumpKey(j), tExit: j.tExit as number | null })));
  return { logs, passes, match };
}
