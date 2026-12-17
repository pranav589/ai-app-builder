import type { BackendLayout } from "@app/shared/app-runtime/app-doc"
import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import { DELETE_ACCOUNT, DELETE_ACCOUNT_SOURCE } from "./delete-account"
import { schemaSql, storageSql } from "./schema-sql"

// What an exported app carries so its owner can recreate the backend in any Supabase project, laid out the way the
// Supabase CLI expects.

const README = `## Backend (Supabase)

The app talks to your Supabase project directly. Its address and publishable key are in \`lib/supabase-config.ts\`, so it runs as is. Row level security decides what each visitor may read and write.

To use another project:

1. Create a project at supabase.com and put its values in a \`.env\` file:

   \`\`\`
   EXPO_PUBLIC_SUPABASE_URL=https://<ref>.supabase.co
   EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<publishable key>
   \`\`\`

2. Create the tables, access rules and file bucket, and the account-deletion function:

   \`\`\`
   npx supabase link --project-ref <ref>
   npx supabase db push
   npx supabase functions deploy ${DELETE_ACCOUNT} --no-verify-jwt
   \`\`\`

3. In Authentication settings, turn off "Confirm email" (the app signs people in as soon as they sign up).
`

export const exportFiles = (model: DataModel, { tablePrefix }: BackendLayout) => ({
  files: {
    "supabase/migrations/00000000000000_app.sql": `${schemaSql(model, tablePrefix)}\n${storageSql(model)}`,
    [`supabase/functions/${DELETE_ACCOUNT}/index.ts`]: DELETE_ACCOUNT_SOURCE,
  },
  readme: README,
})
