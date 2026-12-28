import { itemsRelation, pricePath } from "@app/shared/app-runtime/payment-rule"
import type { DataCollection, DataModel, PaymentRule } from "@app/shared/app-runtime/data-model-types"
import { columnOf } from "./push-sql"
import { directTableName, limit, table } from "./table-names"

// The database side of payment rules. Only the app's payment function (with the service key) records a payment: the
// paid field is left out of what clients may write (schema-sql.ts), and once a record is paid, what decided its amount
// can't change, so nobody pays for one seat and then makes it five.

/** Where the app's payments are kept, for its payment function only. An app with a table prefix shares its database. */
export const paymentsTable = (prefix: string) => `${limit(`app_payments${prefix ? `_${directTableName("", prefix)}` : ""}`)}`

const PAYMENTS = (prefix: string) => {
  const name = paymentsTable(prefix)
  return `create table if not exists public."${name}" (
  id uuid primary key default gen_random_uuid(),
  collection text not null,
  record_id text not null,
  owner_id uuid not null,
  amount integer not null,
  currency text not null,
  status text not null default 'created',
  checkout_id text unique,
  provider_payment_id text,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index if not exists "${limit(`${name}_record`)}" on public."${name}" (collection, record_id);
alter table public."${name}" enable row level security;
revoke all on table public."${name}" from anon, authenticated;`
}

const REFUSE = `raise exception 'This has been paid for, so what it costs can''t change.' using errcode = '42501';`
// Clients reach the database as these roles; the payment function and the database's own jobs don't.
const CLIENT = `current_user in ('anon', 'authenticated')`

const guardName = (kind: "guard" | "lines", c: DataCollection, prefix: string) => `public."${limit(`app_pay_${kind}_${directTableName(c.name, prefix)}`)}"`

/** A paid record keeps the relation and quantity its amount came from. */
function guardSql(c: DataCollection, rule: PaymentRule, model: DataModel, prefix: string): string {
  const columns = [rule.price && pricePath(rule.price, c, model.collections)?.relation, rule.quantity].flatMap((f) => (f && columnOf(c, f)) || [])
  const paid = columnOf(c, rule.paid)
  const fn = guardName("guard", c, prefix)
  if (!columns.length || !paid) return `drop function if exists ${fn}() cascade;`
  return `create or replace function ${fn}() returns trigger language plpgsql set search_path = '' as $$
begin
  if ${CLIENT} and old."${paid}" is not null and (${columns.map((col) => `new."${col}" is distinct from old."${col}"`).join(" or ")}) then
    ${REFUSE}
  end if;
  return new;
end $$;
drop trigger if exists app_pay_guard on ${table(c.name, prefix)};
create trigger app_pay_guard before update on ${table(c.name, prefix)} for each row execute function ${fn}();`
}

/** The lines of a paid order can't be added, changed or removed. */
function linesSql(items: DataCollection, order: DataCollection, rule: PaymentRule, prefix: string): string | undefined {
  const relation = itemsRelation(items, order.name)
  const column = relation && columnOf(items, relation)
  const paid = columnOf(order, rule.paid)
  if (!column || !paid) return undefined
  const fn = guardName("lines", items, prefix)
  return `create or replace function ${fn}() returns trigger language plpgsql set search_path = '' as $$
begin
  if ${CLIENT} and exists (select 1 from ${table(order.name, prefix)} o where o.id in (old."${column}", new."${column}") and o."${paid}" is not null) then
    ${REFUSE}
  end if;
  return coalesce(new, old);
end $$;
drop trigger if exists app_pay_lines on ${table(items.name, prefix)};
create trigger app_pay_lines before insert or update or delete on ${table(items.name, prefix)} for each row execute function ${fn}();`
}

/** The payments table and the guards, and the removal of guards for rules that are gone. */
export function paymentSql(model: DataModel, prefix: string): string[] {
  const payable = model.collections.filter((c) => c.payment)
  const lines = new Map(payable.flatMap((c) => (c.payment!.items ? [[c.payment!.items.collection, c] as const] : [])))
  return [
    ...(payable.length ? [PAYMENTS(prefix)] : []),
    ...model.collections.map((c) => (c.payment ? guardSql(c, c.payment, model, prefix) : `drop function if exists ${guardName("guard", c, prefix)}() cascade;`)),
    ...model.collections.map((c) => {
      const order = lines.get(c.name)
      return (order && linesSql(c, order, order.payment!, prefix)) ?? `drop function if exists ${guardName("lines", c, prefix)}() cascade;`
    }),
  ]
}
