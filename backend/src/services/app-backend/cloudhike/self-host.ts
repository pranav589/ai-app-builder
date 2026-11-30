import { backendReadme } from "../backend-readme"
import { selfHostFiles } from "../self-host-files"

const DIR = "src/services/app-backend/cloudhike"

export const selfHost = () => ({
  files: selfHostFiles({
    files: [
      [`${DIR}/services.ts`, "server/services.ts"],
      [`${DIR}/auth.ts`, "server/auth.ts"],
      [`${DIR}/storage.ts`, "server/storage.ts"],
    ],
    envKeys: ["AUTH_URL", "AUTH_PUBLISHABLE_KEY", "S3_ENDPOINT", "S3_BUCKET", "S3_REGION", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"],
    envExample: `# From your CloudHike project's environment (CloudHike dashboard -> your project -> Environment).
DATABASE_URL=postgresql://user:password@host:6543/postgres
DIRECT_URL=postgresql://user:password@host:5432/postgres
AUTH_URL=https://your-auth-url
AUTH_PUBLISHABLE_KEY=your-auth-publishable-key
S3_ENDPOINT=https://your-storage-endpoint
S3_BUCKET=your-bucket
S3_REGION=auto
S3_ACCESS_KEY_ID=your-access-key-id
S3_SECRET_ACCESS_KEY=your-secret-access-key
`,
    dependencies: { "@aws-sdk/client-s3": "^3.1169.0" },
  }),
  readme: backendReadme(
    "CloudHike",
    "Open your CloudHike dashboard, open the project this app uses, and go to its environment settings. You need: `DATABASE_URL`, `DIRECT_URL`, `AUTH_URL`, `AUTH_PUBLISHABLE_KEY`, and the `S3_*` values (endpoint, bucket, access key id, secret access key)."
  ),
})
