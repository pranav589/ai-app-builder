import type { DataCollection, DataModel, ScheduleRule } from "@app/shared/app-runtime/data-model-types"
import { parseScheduleRules, SCHEDULE_EVERY_MINUTES } from "@app/shared/app-runtime/schedule-rule"
import { columnOf, literal, personSql, textSql } from "./push-sql"
import { directTableName, limit, table } from "./table-names"

// Schedule rules for an app that talks to its Supabase project directly: one function runs every rule, and pg_cron
// calls it every few minutes. Each rule is its own block, so one that fails (a column it needs is gone) is a warning in
// the database log and the others still run. Nothing a client can call reaches any of it.

/** Records one rule changes or deletes per run, so a backlog is worked through over a few runs rather than all at once. */
const BATCH = 500
/** Pushes one rule sends per run; app_push_send has its own limits per person. */
const PUSH_BATCH = 200
/** A push about a moment that came while the app's clock was off (pg_cron missing, rules just added) is old news. */
const PUSH_WITHIN = "1 day"

const value = (v: string | number | boolean) => (typeof v === "string" ? literal(v) : String(v))

/** The record's moment, from the row called `row`. */
function momentSql(rule: ScheduleRule, c: DataCollection, row: string) {
  const column = rule.at.field === "createdAt" ? "created_at" : columnOf(c, rule.at.field)
  const minutes = rule.at.minutes ?? 0
  return minutes ? `(${row}."${column}" + interval '${minutes} minutes')` : `${row}."${column}"`
}

/** A boolean that was never set counts as false, so "match": { "done": false } finds records nobody ticked. */
function matchSql(values: Record<string, string | number | boolean>, c: DataCollection, row: string) {
  return Object.entries(values).map(([name, v]) => {
    const column = `${row}."${columnOf(c, name)}"`
    return typeof v === "boolean" ? `${column} is ${v ? "true" : "not true"}` : `${column} = ${value(v)}`
  })
}

/** The rule's block in the tick function; undefined when a field it names has no column. */
function ruleSql(rule: ScheduleRule, name: string, c: DataCollection, model: DataModel, prefix: string): string | undefined {
  const named = [...(rule.at.field === "createdAt" ? [] : [rule.at.field]), ...Object.keys(rule.match ?? {}), ...Object.keys(rule.set ?? {})]
  if (named.some((n) => !columnOf(c, n))) return undefined
  const t = table(c.name, prefix)
  const due = [`${momentSql(rule, c, "t")} <= now()`, ...matchSql(rule.match ?? {}, c, "t")]
  const body = rule.notify ? notifySql(rule, name, c, model, prefix, due) : rule.set ? setSql(rule.set, c, t, due) : `delete from ${t} where id in (select t.id from ${t} t where ${due.join(" and ")} limit ${BATCH});`
  return body && `  begin
${body}
  exception when others then
    raise warning 'schedule ${name.replace(/'/g, "")}: %', sqlerrm;
  end;`
}

function setSql(values: Record<string, string | number | boolean>, c: DataCollection, t: string, due: string[]) {
  const assignments = Object.entries(values).map(([name, v]) => `"${columnOf(c, name)}" = ${value(v)}`)
  // Only records the rule would still change, so it doesn't touch the same ones on every run.
  const changes = `not (${matchSql(values, c, "t").join(" and ")})`
  return `    update ${t} set ${assignments.join(", ")} where id in (select t.id from ${t} t where ${[...due, changes].join(" and ")} limit ${BATCH});`
}

function notifySql(rule: ScheduleRule, name: string, c: DataCollection, model: DataModel, prefix: string, due: string[]) {
  const message = rule.notify!
  const people = message.to.map((path) => personSql(path, "r", c, model, prefix))
  const viaRelation = message.openId && message.openId !== "id" ? message.openId : undefined
  if (people.some((p) => !p) || (viaRelation && !columnOf(c, viaRelation))) return undefined
  // The moment is part of what was sent about, so a record moved to a new time is told about again.
  const target = `concat_ws(':', t.id, ${momentSql(rule, c, "t")})`
  const openId = message.opens ? `r."${viaRelation ? columnOf(c, viaRelation) : "id"}"` : "null"
  return `    for r in
      select t.*, ${target} as app_schedule_target from ${table(c.name, prefix)} t
      where ${[...due, `${momentSql(rule, c, "t")} > now() - interval '${PUSH_WITHIN}'`].join(" and ")}
        and not exists (select 1 from public.app_schedule_sent s where s.rule = ${literal(name)} and s.target = ${target})
      order by ${momentSql(rule, c, "t")} limit ${PUSH_BATCH}
    loop
      insert into public.app_schedule_sent (rule, target) values (${literal(name)}, r.app_schedule_target) on conflict do nothing;
      perform public.app_push_send(${literal(name)}, null, array[${people.join(", ")}]::uuid[], r.app_schedule_target,
        ${textSql(message.title, c, "r")}, ${message.body ? textSql(message.body, c, "r") : "null"}, ${message.opens ? literal(message.opens) : "null"}, ${openId});
    end loop;`
}

/**
 * The tick function and its pg_cron job, or, for an app without rules, their removal. `sends` says some rule pushes,
 * so the push setup (push-sql.ts) must be there too.
 */
export function scheduleSql(model: DataModel, prefix: string): { sql: string[]; sends: boolean } {
  const tick = `public."${limit(`app_schedule_tick${prefix ? `_${directTableName("", prefix)}` : ""}`)}"`
  const job = limit(`app-schedule${prefix ? `-${prefix}` : ""}`)
  // Parsed again because an imported repository's data model was never checked, and these rules become SQL.
  const rules = model.collections.flatMap((c) => parseScheduleRules(c.schedule, c, model.collections).map((rule, i) => ({ rule, sql: ruleSql(rule, `${c.name}:schedule:${i}`, c, model, prefix) })))
  const blocks = rules.flatMap((r) => r.sql ?? [])
  if (!blocks.length)
    return {
      sends: false,
      sql: [
        `do $$
begin
  if to_regnamespace('cron') is not null and exists (select 1 from cron.job where jobname = '${job}') then
    perform cron.unschedule('${job}');
  end if;
exception when others then
  raise warning 'schedule rules: %', sqlerrm;
end $$;
drop function if exists ${tick}();`,
      ],
    }
  return {
    sends: rules.some((r) => r.sql && r.rule.notify),
    sql: [
      `-- What scheduled pushes were sent, so each record and moment is told once; kept two days, past the one a push waits.
create table if not exists public.app_schedule_sent (
  rule text not null,
  target text not null,
  sent_at timestamptz not null default now(),
  primary key (rule, target)
);
alter table public.app_schedule_sent enable row level security;
revoke all on table public.app_schedule_sent from anon, authenticated;

create or replace function ${tick}()
returns void language plpgsql security definer set search_path = '' as $$
declare r record;
begin
${blocks.join("\n")}
  delete from public.app_schedule_sent where sent_at < now() - interval '2 days';
end $$;
revoke all on function ${tick}() from public, anon, authenticated;

-- pg_cron runs the rules. Without it the app works and nothing happens on the clock.
do $$
begin
  if to_regnamespace('cron') is null then
    create extension if not exists pg_cron;
  end if;
  perform cron.schedule('${job}', '*/${SCHEDULE_EVERY_MINUTES} * * * *', 'select ${tick}()');
exception when others then
  raise warning 'schedule rules are off, pg_cron is not available: %', sqlerrm;
end $$;`,
    ],
  }
}
