import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import { directTableName, table } from "./table-names"

/**
 * Has Supabase Realtime announce changes to the "live" collections. It checks each table's read policy for every
 * listener, so people only hear about records they may read; a deletion is announced to all, with the id alone.
 * A table that stops being live stays announced: nothing listens, and its owner may have turned it on themselves.
 */
export const liveSql = (model: DataModel, prefix: string): string[] =>
  model.collections
    .filter((c) => c.live)
    .map((c) => {
      const bare = directTableName(c.name, prefix)
      return `do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = '${bare}') then
    alter publication supabase_realtime add table ${table(c.name, prefix)};
  end if;
exception when others then
  raise warning 'live updates of ${bare} are off: %', sqlerrm;
end $$;`
    })
