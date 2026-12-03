// The environment for the Expo/Metro processes that build a project's generated code. They need a working Node and
// OS environment, not this server's secrets (database URL, LLM and S3 keys, encryption key, tokens), so those aren't
// passed on: the child gets this list plus Expo's own EXPO_* settings.
const PASS = new Set([
  "PATH", "Path", "PATHEXT", "SystemRoot", "SYSTEMROOT", "windir", "COMSPEC", "ComSpec",
  "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "TMPDIR",
  "LANG", "LC_ALL", "TZ", "NODE_ENV",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy",
])

// Credentials Expo reads from the environment; the platform uses each user's own token instead.
const EXPO_SECRETS = new Set(["EXPO_TOKEN", "EXPO_APPLE_PASSWORD", "EXPO_ASC_API_KEY_PATH"])

export function expoChildEnv(source: NodeJS.ProcessEnv = process.env, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [key, value] of Object.entries(source)) {
    if (value === undefined) continue
    if (PASS.has(key) || (key.startsWith("EXPO_") && !EXPO_SECRETS.has(key))) env[key] = value
  }
  return { ...env, ...extra }
}
