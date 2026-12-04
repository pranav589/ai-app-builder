import { describe, expect, it } from "vitest"

import { buildUpdateReportScript, buildUpdateWorkflowYaml } from "../eas-update-config"

describe("buildUpdateWorkflowYaml", () => {
  const yaml = buildUpdateWorkflowYaml()

  it("publishes to the production channel with the environment SDK 55+ requires", () => {
    expect(yaml).toContain('eas update --channel production --message "$UPDATE_MESSAGE" --environment production --non-interactive --json')
  })

  it("passes the message through an env var, never pasted into the shell command", () => {
    expect(yaml).toContain("UPDATE_MESSAGE: ${{ inputs.message }}")
    expect(yaml).not.toMatch(/--message "\$\{\{/)
  })

  it("runs the publish step with pipefail and always reports its outcome", () => {
    const publish = yaml.slice(yaml.indexOf("- name: Publish update"), yaml.indexOf("- name: Report update result"))
    expect(publish).toContain("shell: bash")
    expect(yaml).toContain("UPDATE_OUTCOME: ${{ steps.eas-update.outcome }}")
  })

  it("installs expo-updates like a build does, so the fingerprints match", () => {
    expect(yaml).toContain("npx expo install expo-updates expo-linking -- --legacy-peer-deps")
  })
})

describe("buildUpdateReportScript", () => {
  it("is valid JavaScript with the webhook URL baked in", () => {
    const script = buildUpdateReportScript({ webhookUrl: "https://tendril.test/api/publish/update-webhook" })
    expect(script).toContain('"https://tendril.test/api/publish/update-webhook"')
    expect(() => new Function("require", "process", script)).not.toThrow()
  })
})
