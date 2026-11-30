import { backendReadme } from "../backend-readme"
import { selfHostFiles } from "../self-host-files"

const DIR = "src/services/app-backend/supabase"

export const selfHost = () => ({
  files: selfHostFiles({
    files: [
      [`${DIR}/services.ts`, "server/services.ts"],
      [`${DIR}/auth.ts`, "server/auth.ts"],
      [`${DIR}/storage.ts`, "server/storage.ts"],
    ],
    envKeys: ["SUPABASE_URL", "SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"],
    envExample: `# From your Supabase project (dashboard -> Project Settings -> Database and API Keys).
# Use the pooler connection string: port 6543 for DATABASE_URL, port 5432 for DIRECT_URL.
DATABASE_URL=postgresql://postgres.your-ref:password@aws-0-region.pooler.supabase.com:6543/postgres
DIRECT_URL=postgresql://postgres.your-ref:password@aws-0-region.pooler.supabase.com:5432/postgres
SUPABASE_URL=https://your-ref.supabase.co
SUPABASE_ANON_KEY=your-anon-key
SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
`,
    dependencies: {},
  }),
  readme: backendReadme(
    "Supabase",
    "Open your Supabase dashboard, open the project this app uses, and go to Project Settings. You need: `DATABASE_URL` and `DIRECT_URL` (the pooler connection strings under Database, with your database password), `SUPABASE_URL`, and the `anon` and `service_role` keys under API Keys. Under Storage, also make sure a private bucket named `uploads` exists (the builder creates it when it sets the project up)."
  ),
})
