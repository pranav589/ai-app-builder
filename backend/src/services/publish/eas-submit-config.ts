import { postReportJs, saveReportJs } from "./eas-config"

// Store submission runs `eas submit` in the creator's repo, like builds. The store keys reach the runner as repo
// secrets (written just before dispatch) and are turned into files and an eas.json submit profile by
// configure-submit.js at run time, so they are never committed. `eas submit` has no JSON output (eas-cli 28 docs),
// so success is the submit step's outcome and a failure reports the end of its log.

export const SUBMIT_PROFILE = "tendril"
/** Repo secrets holding the store keys, as JSON. */
export const ASC_KEY_SECRET = "ASC_API_KEY"
export const PLAY_KEY_SECRET = "GOOGLE_PLAY_SERVICE_ACCOUNT"

export function buildSubmitWorkflowYaml(): string {
  return `name: EAS Submit

on:
  workflow_dispatch:
    inputs:
      submission_id:
        description: "Internal submission ID"
        required: true
        type: string
      platform:
        description: "android or ios"
        required: true
        type: string
      eas_build_id:
        description: "The EAS build to submit"
        required: true
        type: string
      track:
        description: "Google Play track (Android only)"
        required: false
        type: string
      asc_app_id:
        description: "App Store Connect app ID (iOS only)"
        required: false
        type: string

jobs:
  submit:
    runs-on: ubuntu-latest
    env:
      EXPO_TOKEN: \${{ secrets.EXPO_TOKEN }}
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Node.js
        uses: actions/setup-node@v4
        with:
          node-version: 20

      - name: Setup Expo and EAS
        uses: expo/expo-github-action@v8
        with:
          eas-version: latest
          token: \${{ secrets.EXPO_TOKEN }}
          packager: npm

      - name: Install dependencies
        # eas-cli reads the app config, which names config plugins it loads from node_modules.
        run: npm install --legacy-peer-deps

      - name: Configure submission
        env:
          ${ASC_KEY_SECRET}: \${{ secrets.${ASC_KEY_SECRET} }}
          ${PLAY_KEY_SECRET}: \${{ secrets.${PLAY_KEY_SECRET} }}
          SUBMIT_PLATFORM: \${{ inputs.platform }}
          SUBMIT_TRACK: \${{ inputs.track }}
          ASC_APP_ID: \${{ inputs.asc_app_id }}
        run: node .github/scripts/configure-submit.js

      - name: Submit to the store
        id: eas-submit
        continue-on-error: true
        shell: bash
        env:
          SUBMIT_PLATFORM: \${{ inputs.platform }}
          EAS_BUILD_ID: \${{ inputs.eas_build_id }}
        run: |
          eas submit --platform "$SUBMIT_PLATFORM" --id "$EAS_BUILD_ID" --profile ${SUBMIT_PROFILE} --non-interactive --wait 2>&1 | tee submit.log

      - name: Report submission result
        if: always()
        env:
          PUBLISH_WEBHOOK_SECRET: \${{ secrets.PUBLISH_WEBHOOK_SECRET }}
          SUBMISSION_ID: \${{ inputs.submission_id }}
          SUBMIT_OUTCOME: \${{ steps.eas-submit.outcome }}
          GITHUB_SERVER_URL: \${{ github.server_url }}
          GITHUB_REPOSITORY: \${{ github.repository }}
          GITHUB_RUN_ID: \${{ github.run_id }}
        run: node .github/scripts/report-submit.js

      - name: Save report for Tendril
        # Kept as a run artifact so Tendril can still read the result if the report above couldn't reach it
        # (services/publish/report-sweeper.ts).
        if: always()
        uses: actions/upload-artifact@v4
        with:
          name: tendril-report
          path: tendril-report.json
          if-no-files-found: ignore
          retention-days: 7
`
}

/**
 * Writes the store key to a file outside the checkout and adds the submit profile to eas.json (key names from the
 * eas.json reference: ascApiKeyPath/ascApiKeyIssuerId/ascApiKeyId/ascAppId, serviceAccountKeyPath/track).
 */
export function buildConfigureSubmitScript(): string {
  return `const fs = require("node:fs")
const path = require("node:path")

const platform = process.env.SUBMIT_PLATFORM
const dir = process.env.RUNNER_TEMP || require("node:os").tmpdir()
const eas = JSON.parse(fs.readFileSync("eas.json", "utf8"))
let profile

if (platform === "ios") {
  const key = JSON.parse(process.env.${ASC_KEY_SECRET} || "null")
  if (!key) throw new Error("No App Store Connect key was provided")
  const keyPath = path.join(dir, "asc-api-key.p8")
  fs.writeFileSync(keyPath, key.p8, { mode: 0o600 })
  profile = { ios: { ascApiKeyPath: keyPath, ascApiKeyIssuerId: key.issuerId, ascApiKeyId: key.keyId, ascAppId: process.env.ASC_APP_ID } }
} else if (platform === "android") {
  const sa = process.env.${PLAY_KEY_SECRET}
  if (!sa) throw new Error("No Google Play service account was provided")
  const keyPath = path.join(dir, "play-service-account.json")
  fs.writeFileSync(keyPath, sa, { mode: 0o600 })
  profile = { android: { serviceAccountKeyPath: keyPath, track: process.env.SUBMIT_TRACK || "internal" } }
} else {
  throw new Error("Unknown platform: " + platform)
}

eas.submit = Object.assign({}, eas.submit, { ${JSON.stringify(SUBMIT_PROFILE)}: profile })
fs.writeFileSync("eas.json", JSON.stringify(eas, null, 2) + "\\n")
console.log("Submit profile ready for", platform)
`
}

/** Signs and posts the submission's result to Tendril. A failure carries the end of the `eas submit` log. */
export function buildSubmitReportScript(opts: { webhookUrl: string }): string {
  return `const fs = require("node:fs")
const crypto = require("node:crypto")

const WEBHOOK_URL = ${JSON.stringify(opts.webhookUrl)}

function logTail() {
  try {
    const text = fs.readFileSync("submit.log", "utf8").replace(/\\u001b\\[[0-9;]*m/g, "")
    const lines = text.split("\\n").map((l) => l.trim()).filter(Boolean)
    return lines.slice(-12).join("\\n").slice(-1500)
  } catch {
    return ""
  }
}

async function main() {
  const secret = process.env.PUBLISH_WEBHOOK_SECRET
  const repo = process.env.GITHUB_REPOSITORY
  const runId = process.env.GITHUB_RUN_ID
  const serverUrl = process.env.GITHUB_SERVER_URL || "https://github.com"
  const ok = process.env.SUBMIT_OUTCOME === "success"

  const payload = {
    submissionId: process.env.SUBMISSION_ID,
    status: ok ? "submitted" : "failed",
    error: ok ? null : logTail() || "eas submit failed. Check the workflow run log for details.",
    workflowRunUrl: repo && runId ? serverUrl + "/" + repo + "/actions/runs/" + runId : null,
  }
  const body = JSON.stringify(payload)
  console.log("Reporting submission result:", body)
  // Saved first: if the post below fails, Tendril reads it from the run's artifact instead.
  ${saveReportJs("body")}

  if (!secret) {
    console.error("PUBLISH_WEBHOOK_SECRET is not set")
    process.exit(1)
  }
  ${postReportJs("body")}
}

main().catch((e) => {
  console.error("Failed to report the submission:", e)
  process.exit(1)
})
`
}
