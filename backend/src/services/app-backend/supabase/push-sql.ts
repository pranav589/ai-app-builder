import type { DataCollection, DataModel, NotifyRule } from "@app/shared/app-runtime/data-model-types"
import { MEMBERS, membersLink, notifyTextParts, parseNotifyRules, recipientPath } from "@app/shared/app-runtime/notify-rule"
import { recipientRole } from "@app/shared/app-runtime/roles"
import { effectiveFields } from "../postgres-data/data"
import { peopleWithRole } from "./role-sql"
import { directTableName, limit, literal, table } from "./table-names"

// Push notifications for an app that talks to its Supabase project directly: a trigger per collection works out who
// to tell and hands the messages to Expo's push service with pg_net, which sends them once the save is committed.
// Clients can only register their own phone; nothing they can call sends anything. Whatever goes wrong in here is a
// warning in the database log and never fails the save that caused it.

const EXPO_PUSH = "https://exp.host/--/api/v2/push/send"
/** Pushes an hour one person can receive, and things one person can do in an hour that send any: room for a busy chat, not for spam. */
const MAX_RECEIVED = 100
const MAX_CAUSED = 200
const PHONES_PER_PERSON = 10
/** Each person told is a request of its own, made while the record is saved. */
const MAX_MEMBERS = 100
/** A push that failed is sent again only while it is still news. */
const RETRY_WITHIN = "15 minutes"
const SEND = (body: string) => `net.http_post(url := '${EXPO_PUSH}', body := ${body}, headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb)`

const internal = (signature: string) => `revoke all on function public.${signature} from public, anon, authenticated;`
const forClients = (signature: string, roles: string) => `${internal(signature)}\ngrant execute on function public.${signature} to ${roles};`

const SETUP = `-- pg_net sends the requests. Without it the app works and sends no pushes.
do $$
begin
  if to_regnamespace('net') is null then
    create extension if not exists pg_net with schema extensions;
  end if;
exception when others then
  raise warning 'push notifications are off, pg_net is not available: %', sqlerrm;
end $$;

-- A phone belongs to whoever signed in on it last. expo_project is the Expo project its token is for, and project the
-- Tendril project when it is a preview in the Tendril app, which needs it to open the right one.
create table if not exists public.app_push_tokens (
  token text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null,
  expo_project text not null,
  project text,
  updated_at timestamptz not null default clock_timestamp()
);
create index if not exists app_push_tokens_user_idx on public.app_push_tokens (user_id);
alter table public.app_push_tokens enable row level security;
revoke all on table public.app_push_tokens from anon, authenticated;

-- What was sent in the last day, for the limits below. request_id is pg_net's and messages what it sent, until its
-- answer has been read.
create table if not exists public.app_push_log (
  id bigint generated always as identity primary key,
  rule text not null,
  actor uuid references auth.users(id) on delete cascade,
  recipient uuid not null references auth.users(id) on delete cascade,
  target text not null,
  sent_at timestamptz not null default now(),
  request_id bigint
);
alter table public.app_push_log add column if not exists messages jsonb, add column if not exists retried boolean not null default false;
create index if not exists app_push_log_recipient_idx on public.app_push_log (recipient, sent_at);
create index if not exists app_push_log_actor_idx on public.app_push_log (actor, sent_at);
create index if not exists app_push_log_sent_idx on public.app_push_log (sent_at);
alter table public.app_push_log enable row level security;
revoke all on table public.app_push_log from anon, authenticated;

create or replace function public.app_push_register(device_token text, device_platform text, device_expo_project text, device_project text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Sign in first.'; end if;
  if device_token !~ '^Expo(nent)?PushToken\\[[^\\]]{1,200}\\]$' or device_platform not in ('android', 'ios')
    or device_expo_project !~ '^[0-9A-Za-z-]{1,64}$' or length(device_project) > 64 then
    raise exception 'Not a push token.';
  end if;
  insert into public.app_push_tokens (token, user_id, platform, expo_project, project)
  values (device_token, me, device_platform, device_expo_project, device_project)
  on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform, expo_project = excluded.expo_project, project = excluded.project, updated_at = excluded.updated_at;
  delete from public.app_push_tokens t where t.token in (
    select o.token from public.app_push_tokens o where o.user_id = me order by o.updated_at desc offset ${PHONES_PER_PERSON});
end $$;
${forClients("app_push_register(text, text, text, text)", "authenticated")}

-- Open to anyone holding the token, which only that phone does: by the time the app knows someone is signed out, their
-- session is already gone.
create or replace function public.app_push_unregister(device_token text)
returns void language sql security definer set search_path = '' as $$
  delete from public.app_push_tokens where token = device_token;
$$;
${forClients("app_push_unregister(text)", "anon, authenticated")}

-- Reads Expo's answers: forgets phones it says no longer have the app (it names the token only in the message), and
-- sends once more what failed on its way there (no answer, too many requests, Expo down) while it is still news.
-- There is no scheduler, so this runs at the next push the app sends. Also forgets old sends.
create or replace function public.app_push_tidy()
returns void language plpgsql security definer set search_path = '' as $$
declare answer record;
begin
  delete from public.app_push_log where sent_at < now() - interval '1 day';
  for answer in
    select l.id, l.messages, l.retried, l.sent_at, r.status_code, r.content, r.error_msg
    from public.app_push_log l join net._http_response r on r.id = l.request_id
    order by l.id limit 20 for update of l skip locked
  loop
    if answer.status_code = 200 then
      update public.app_push_log set request_id = null, messages = null where id = answer.id;
      if answer.content like '%DeviceNotRegistered%' then
        delete from public.app_push_tokens t using jsonb_array_elements(answer.content::jsonb -> 'data') ticket
        where ticket -> 'details' ->> 'error' = 'DeviceNotRegistered' and position(t.token in ticket ->> 'message') > 0;
      end if;
    elsif not answer.retried and answer.messages is not null and answer.sent_at > now() - interval '${RETRY_WITHIN}'
      and (answer.status_code is null or answer.status_code = 429 or answer.status_code >= 500) then
      update public.app_push_log set retried = true, request_id = ${SEND("answer.messages")} where id = answer.id;
    else
      update public.app_push_log set request_id = null, messages = null where id = answer.id;
      raise warning 'push not delivered: %', coalesce(answer.error_msg, 'Expo answered ' || answer.status_code);
    end if;
  end loop;
exception when others then
  raise warning 'push tidy-up: %', sqlerrm;
end $$;
${internal("app_push_tidy()")}

create or replace function public.app_push_send(rule_name text, who uuid, people uuid[], about text, title text, body text, opens text, open_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  person uuid;
  batch record;
begin
  for person in select distinct p from unnest(people) p where p is not null and p is distinct from who loop
    continue when not exists (select 1 from public.app_push_tokens t where t.user_id = person);
    -- Liking, unliking and liking again tells someone once.
    continue when exists (
      select 1 from public.app_push_log l
      where l.recipient = person and l.rule = rule_name and l.actor is not distinct from who and l.target = about and l.sent_at > now() - interval '1 hour');
    continue when (select count(*) from public.app_push_log l where l.recipient = person and l.sent_at > now() - interval '1 hour') >= ${MAX_RECEIVED};
    continue when (select count(distinct l.target) from public.app_push_log l where l.actor = who and l.target <> about and l.sent_at > now() - interval '1 hour') >= ${MAX_CAUSED};
    -- Expo refuses a request that mixes its projects, and a person can have both the preview and the published app.
    for batch in
      select t.expo_project, jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'to', t.token,
        'title', left(btrim(title), 120),
        'body', nullif(left(btrim(body), 300), ''),
        'sound', 'default',
        'priority', 'high',
        'data', jsonb_build_object('project', t.project, 'opens', opens, 'id', open_id)
      ))) as messages
      from public.app_push_tokens t where t.user_id = person group by t.expo_project
    loop
      insert into public.app_push_log (rule, actor, recipient, target, messages, request_id)
      values (rule_name, who, person, about, batch.messages, ${SEND("batch.messages")});
    end loop;
  end loop;
  perform public.app_push_tidy();
end $$;
${internal("app_push_send(text, uuid, uuid[], text, text, text, text, text)")}`

/** The column a field is stored in, for fields that have one (see effectiveFields). */
export const columnOf = (c: DataCollection, field: string) => effectiveFields(c.fields).find((f) => f.name === field)?.column

/** The user id a recipient path leads to from the row called `row`; undefined when a field on it has no column. */
function personSql(path: string, row: string, c: DataCollection, model: DataModel, prefix: string): string | undefined {
  const steps = recipientPath(path, c, model.collections) ?? []
  if (!steps.length) return `${row}.owner_id`
  const [first, second] = steps
  const firstColumn = columnOf(c, first.name)
  if (!second) return firstColumn && `(select a.owner_id from ${table(first.to!, prefix)} a where a.id = ${row}."${firstColumn}")`
  const secondColumn = columnOf(model.collections.find((x) => x.name === first.to)!, second.name)
  return firstColumn && secondColumn && `(select b.owner_id from ${table(first.to!, prefix)} a join ${table(second.to!, prefix)} b on b.id = a."${secondColumn}" where a.id = ${row}."${firstColumn}")`
}

/** Everyone a push is for, as a uuid[], from the row called `row`; undefined when a field on the way has no column. */
export function peopleSql(to: string[], row: string, c: DataCollection, model: DataModel, prefix: string): string | undefined {
  const lists = to.map((path) => {
    const role = recipientRole(path)
    if (role) return peopleWithRole(role, MAX_MEMBERS)
    if (path !== MEMBERS) {
      const person = personSql(path, row, c, model, prefix)
      return person && `array[${person}]::uuid[]`
    }
    const link = membersLink(c, model.collections)
    const group = link && columnOf(model.collections.find((x) => x.name === link.memberships)!, link.group)
    const field = link && (link.field === "id" ? "id" : columnOf(c, link.field))
    return group && field && `array(select m.owner_id from ${table(link.memberships, prefix)} m where m."${group}" = ${row}."${field}" limit ${MAX_MEMBERS})`
  })
  return lists.every(Boolean) ? lists.join(" || ") : undefined
}

/** The trigger's variable for whoever is acting; named so that no field of an app clashes with it. */
const ACTOR = "app_actor"
const ACTOR_NAME = `coalesce((select nullif(left(btrim(u.raw_user_meta_data ->> 'name'), 60), '') from auth.users u where u.id = ${ACTOR}), 'Someone')`

/** A push's text with {field} read from the row called `row` ({actor} only exists in a trigger). */
export function textSql(text: string, c: DataCollection, row = "new") {
  const parts = notifyTextParts(text).map((p) => (p.name === undefined ? literal(p.text) : p.name === "actor" ? ACTOR_NAME : `${row}."${columnOf(c, p.name)}"::text`))
  return `concat(${parts.join(", ")})`
}

/**
 * What makes a second push a repeat of the first. An update: the same change to the same record. A record a person
 * has once (a like, a follow), which comes back under a new id when they undo and redo it: the records it points at.
 * Any other new record (a message, a booking) is never a repeat.
 */
function aboutSql(rule: NotifyRule, c: DataCollection, changed: string | undefined) {
  if (rule.on === "update") return `concat_ws(':', new.id, new."${changed}"::text)`
  const relations = c.fields.filter((f) => f.type === "relation" && columnOf(c, f.name))
  const oncePerPerson = c.unique?.some((set) => set.includes("ownerId")) || relations.length === c.fields.length
  return oncePerPerson && relations.length ? `concat_ws(':', ${relations.map((f) => `new."${columnOf(c, f.name)}"`).join(", ")})` : "new.id"
}

function ruleSql(rule: NotifyRule, name: string, c: DataCollection, model: DataModel, prefix: string): string | undefined {
  const { field, becomes, mutual } = rule.when ?? {}
  const named = [...(field ? [field] : []), ...(rule.openId && rule.openId !== "id" ? [rule.openId] : []), ...notifyTextParts(`${rule.title}${rule.body ?? ""}`).flatMap((p) => (p.name && p.name !== "actor" ? [p.name] : []))]
  const people = peopleSql(rule.to, "new", c, model, prefix)
  if (!people || named.some((n) => !columnOf(c, n))) return undefined

  const column = field && columnOf(c, field)
  const value = typeof becomes === "string" ? literal(becomes) : becomes
  const has = (row: string) => (column && value !== undefined ? [`${row}."${column}" = ${value}`] : [])
  const conditions = [
    `tg_op = '${rule.on === "create" ? "INSERT" : "UPDATE"}'`,
    ...(rule.on === "update" ? [`old."${column}" is distinct from new."${column}"`] : []),
    ...has("new"),
    ...(mutual ? [`exists (select 1 from ${table(c.name, prefix)} r where ${[`r.owner_id = ${personSql(rule.to[0], "new", c, model, prefix)}`, `${personSql(rule.to[0], "r", c, model, prefix)} = ${ACTOR}`, ...has("r")].join(" and ")})`] : []),
  ]
  const openId = rule.opens ? `new."${rule.openId && rule.openId !== "id" ? columnOf(c, rule.openId) : "id"}"` : "null"
  return `  if ${conditions.join("\n    and ")} then
    perform public.app_push_send(${literal(name)}, ${ACTOR}, ${people}, ${aboutSql(rule, c, column)},
      ${textSql(rule.title, c)}, ${rule.body ? textSql(rule.body, c) : "null"}, ${rule.opens ? literal(rule.opens) : "null"}, ${openId});
  end if;`
}

/**
 * The push setup and one trigger per collection with rules; for the others, removes the one an earlier version had.
 * `scheduled` says the app's schedule rules send pushes too, which need the same setup.
 */
export function pushSql(model: DataModel, prefix: string, scheduled = false): string[] {
  const triggers = model.collections.map((c) => {
    const t = table(c.name, prefix)
    const drop = `drop trigger if exists app_push on ${t};`
    // Parsed again because an imported repository's data model was never checked, and these rules become SQL.
    const rules = parseNotifyRules(c.notify, c, model.collections).flatMap((rule, i) => ruleSql(rule, `${c.name}:${i}`, c, model, prefix) ?? [])
    if (!rules.length) return { sql: drop, sends: false }
    const fn = `public."${limit(`app_push_on_${directTableName(c.name, prefix)}`)}"`
    return {
      sends: true,
      sql: `create or replace function ${fn}() returns trigger language plpgsql security definer set search_path = '' as $$
declare ${ACTOR} uuid := auth.uid();
begin
${rules.join("\n")}
  return null;
exception when others then
  raise warning 'push for ${directTableName(c.name, prefix)}: %', sqlerrm;
  return null;
end $$;
revoke all on function ${fn}() from public, anon, authenticated;
${drop}
create trigger app_push after insert or update on ${t} for each row execute function ${fn}();`,
    }
  })
  return [...(scheduled || triggers.some((x) => x.sends) ? [SETUP] : []), ...triggers.map((x) => x.sql)]
}
