import type { AppEnv } from "../contract"

/** The project's address and publishable key: the only Supabase values an app carries. Projects set up earlier have the legacy anon key. */
export const publicConfig = (env: AppEnv) => ({
  SUPABASE_URL: env.SUPABASE_URL,
  SUPABASE_PUBLISHABLE_KEY: env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY,
})
