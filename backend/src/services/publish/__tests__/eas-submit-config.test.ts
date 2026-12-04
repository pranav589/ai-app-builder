import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { buildConfigureSubmitScript, buildSubmitReportScript, buildSubmitWorkflowYaml, SUBMIT_PROFILE } from "../eas-submit-config"

/** Runs the generated configure script in a scratch checkout and returns the eas.json it leaves. */
function configure(env: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "submit-"))
  writeFileSync(join(dir, "eas.json"), JSON.stringify({ build: { "production-aab": {} } }))
  writeFileSync(join(dir, "configure.js"), buildConfigureSubmitScript())
  execFileSync(process.execPath, ["configure.js"], { cwd: dir, env: { ...env, RUNNER_TEMP: dir }, stdio: "pipe" })
  return { dir, eas: JSON.parse(readFileSync(join(dir, "eas.json"), "utf8")) }
}

describe("buildSubmitWorkflowYaml", () => {
  it("submits the given EAS build without prompts and always reports", () => {
    const yaml = buildSubmitWorkflowYaml()
    expect(yaml).toContain(`eas submit --platform "$SUBMIT_PLATFORM" --id "$EAS_BUILD_ID" --profile ${SUBMIT_PROFILE} --non-interactive --wait`)
    expect(yaml).toContain("shell: bash")
    expect(yaml).toContain("node .github/scripts/report-submit.js")
    expect(yaml).toContain("name: tendril-report")
  })
})

describe("buildConfigureSubmitScript", () => {
  it("writes the Play key outside the checkout and adds the submit profile", () => {
    const { dir, eas } = configure({ SUBMIT_PLATFORM: "android", GOOGLE_PLAY_SERVICE_ACCOUNT: '{"type":"service_account"}', SUBMIT_TRACK: "beta" })
    const profile = eas.submit[SUBMIT_PROFILE].android
    expect(profile).toEqual({ serviceAccountKeyPath: join(dir, "play-service-account.json"), track: "beta" })
    expect(readFileSync(profile.serviceAccountKeyPath, "utf8")).toBe('{"type":"service_account"}')
    expect(eas.build).toEqual({ "production-aab": {} })
  })

  it("writes the .p8 and the App Store Connect profile", () => {
    const key = { keyId: "ABC123DEFG", issuerId: "iss-1", p8: "-----BEGIN PRIVATE KEY-----\n" }
    const { dir, eas } = configure({ SUBMIT_PLATFORM: "ios", ASC_API_KEY: JSON.stringify(key), ASC_APP_ID: "1234567890" })
    expect(eas.submit[SUBMIT_PROFILE].ios).toEqual({ ascApiKeyPath: join(dir, "asc-api-key.p8"), ascApiKeyIssuerId: "iss-1", ascApiKeyId: "ABC123DEFG", ascAppId: "1234567890" })
    expect(readFileSync(join(dir, "asc-api-key.p8"), "utf8")).toBe(key.p8)
  })

  it("fails the run when the key secret is missing", () => {
    expect(() => configure({ SUBMIT_PLATFORM: "android" })).toThrow()
  })
})

describe("buildSubmitReportScript", () => {
  it("is valid JavaScript with the webhook URL baked in", () => {
    const script = buildSubmitReportScript({ webhookUrl: "https://tendril.test/api/publish/submit-webhook" })
    expect(script).toContain("https://tendril.test/api/publish/submit-webhook")
    expect(() => new Function("require", "process", script)).not.toThrow()
  })
})
