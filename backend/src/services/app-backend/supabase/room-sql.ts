import { resolveAccess } from "@app/shared/app-runtime/access"
import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import { directTableName, table } from "./table-names"

/** The Realtime channel of one record's room. lib/backend-calls.ts joins the same name. */
export const ROOM_TOPIC = "room:"

/**
 * Lets people into the room of a record (a private Realtime channel) when they may read that record: the function runs
 * as the caller, so the table's own read policy answers. Only someone signed in may say anything, except in an app
 * where anyone may change that record anyway.
 */
export function roomSql(model: DataModel, prefix: string): string[] {
  const rooms = model.collections.filter((c) => c.room)
  if (!rooms.length) return []
  const cases = rooms.map((c) => {
    const sender = resolveAccess(c.access).update === "public" ? "" : "(not sending or (select auth.uid()) is not null) and "
    return `when '${directTableName(c.name, prefix)}' then ${sender}exists(select 1 from ${table(c.name, prefix)} r where r.id = substr(topic, length(split_part(topic, ':', 2)) + ${ROOM_TOPIC.length + 2}))`
  })
  const policy = (name: string, rule: string) => `  drop policy if exists ${name} on realtime.messages;\n  create policy ${name} on realtime.messages ${rule};`
  const allowed = (sending: boolean) => `(extension in ('broadcast', 'presence') and public.app_room_open((select realtime.topic()), ${sending}))`
  return [
    `create or replace function public.app_room_open(topic text, sending boolean) returns boolean language sql stable set search_path = '' as $$ select topic like '${ROOM_TOPIC}%' and case split_part(topic, ':', 2) ${cases.join(" ")} else false end $$;`,
    `do $$
begin
${policy("app_room_join", `for select to anon, authenticated using ${allowed(false)}`)}
${policy("app_room_send", `for insert to anon, authenticated with check ${allowed(true)}`)}
exception when others then
  raise warning 'rooms are off: %', sqlerrm;
end $$;`,
  ]
}
