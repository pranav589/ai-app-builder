import { BACKEND_CALLS_PATH } from "@app/shared/app-backend/providers"
import type { AppClient } from "../../app-client"
import { directTableName } from "../table-names"
import { callsSource, CLIENT_SOURCE, configSource, SUPABASE_CONFIG_PATH, SUPABASE_MODULE, SUPABASE_PATH } from "./files"
import { columnProblems } from "./columns"
import { authHook, collectionHook } from "./hooks"

const guide = (prefix: string) => `- Use "supabase" and "check" from "@/lib/supabase" (it already exists and is configured, don't rewrite it) inside React Query. Read with useQuery: queryFn: async () => check(await supabase.from("<table>").select("...").order("created_at", { ascending: false })). Write with useMutation: check(await supabase.from("<table>").insert(row) | .update(row).eq("id", id) | .delete().eq("id", id)), then invalidate the queries it affects with useQueryClient().
- A collection's table is "${directTableName("<collection>", prefix)}" (lowercase). Its columns are id, created_at, updated_at, owner_id and one per field, spelled as the field with "-" written as "_" and nothing else changed (the field ownerName is the column ownerName, never owner_name). Select them under the names the app uses: "id,createdAt:created_at,ownerId:owner_id,title". Never send id, owner_id or created_at: the database sets them.
- Computed fields are selected by name like a column. A parent record is embedded with "<field>_:<parent table>!<field>(...)".
- Upload a picked photo before saving it: wrap the row in withUploads(row) from "@/lib/supabase".
- Who is signed in comes from the useAuth hook; accounts go through supabase.auth.`

/** `prefix` is the table-name prefix of an app moved from the proxied layout ("" for a new one). */
export const supabaseClient = (prefix: string): AppClient => ({
  queryClientModule: SUPABASE_MODULE,
  modules: [SUPABASE_MODULE, "@supabase/supabase-js"],
  paths: [SUPABASE_PATH, SUPABASE_CONFIG_PATH, BACKEND_CALLS_PATH],
  dependencies: { "@supabase/supabase-js": "^2.120.1", "@tanstack/react-query": "^5.108.0" },
  files: ({ config }) => ({ [SUPABASE_PATH]: CLIENT_SOURCE, [SUPABASE_CONFIG_PATH]: configSource(config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY), [BACKEND_CALLS_PATH]: callsSource(prefix) }),
  // ".invalid" never resolves.
  nowhere: { SUPABASE_URL: "https://backend.invalid", SUPABASE_PUBLISHABLE_KEY: "none" },
  collectionHook: (shape) => collectionHook(shape, prefix),
  authHook,
  guide: guide(prefix),
  columnProblems: (code, model) => columnProblems(code, model, prefix),
  calls: callsSource(prefix),
})
