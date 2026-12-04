import { UPDATE_CHANNEL } from "./eas-config"

/**
 * The GitHub Actions workflow that publishes an over-the-air update from the creator's repo. It installs the same
 * dependencies a build does (expo-updates included), so Expo's fingerprint of the update matches the build's.
 * `shell: bash` gives the publish step pipefail, so a failed `eas update` isn't hidden by the `tee`.
 */
export function buildUpdateWorkflowYaml(): string {
  return `name: EAS Update

on:
  workflow_dispatch:
    inputs:
      update_id:
        description: "Internal update ID"
        required: true
        type: string
      message:
        description: "What changed in this update"
        required: true
        type: string

jobs:
  update:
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
        run: npm install --legacy-peer-deps

      - name: Add expo-updates
        # Same packages as the build workflow, so the update's fingerprint matches the installed build's.
        run: npx expo install expo-updates expo-linking -- --legacy-peer-deps

      - name: Configure updates
        run: node .github/scripts/configure-updates.js

      - name: Publish update
        id: eas-update
        continue-on-error: true
        shell: bash
        env:
          UPDATE_MESSAGE: \${{ inputs.message }}
        run: |
          eas update --channel ${UPDATE_CHANNEL} --message "$UPDATE_MESSAGE" --environment production --non-interactive --json | tee update.json

      - name: Report update result
        if: always()
        env:
          PUBLISH_WEBHOOK_SECRET: \${{ secrets.PUBLISH_WEBHOOK_SECRET }}
          UPDATE_ID: \${{ inputs.update_id }}
          UPDATE_OUTCOME: \${{ steps.eas-update.outcome }}
          GITHUB_SERVER_URL: \${{ github.server_url }}
          GITHUB_REPOSITORY: \${{ github.repository }}
          GITHUB_RUN_ID: \${{ github.run_id }}
        run: node .github/scripts/report-update.js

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
 * Signs and posts the update's result to Tendril (same per-project HMAC as builds). Success is the publish step's
 * outcome; the group id is read from `eas update --json` when its shape allows, and is only informational.
 */
export function buildUpdateReportScript(opts: { webhookUrl: string }): string {
  return `const fs = require("node:fs")
const crypto = require("node:crypto")

const WEBHOOK_URL = ${JSON.stringify(opts.webhookUrl)}

function readGroupId() {
  try {
    const text = fs.readFileSync("update.json", "utf8")
    const start = text.search(/[\\[{]/)
    if (start === -1) return null
    const parsed = JSON.parse(text.slice(start))
    const first = Array.isArray(parsed) ? parsed[0] : parsed
    return (first && (first.group || first.groupId)) || null
  } catch {
    return null
  }
}

async function main() {
  const secret = process.env.PUBLISH_WEBHOOK_SECRET
  const repo = process.env.GITHUB_REPOSITORY
  const runId = process.env.GITHUB_RUN_ID
  const serverUrl = process.env.GITHUB_SERVER_URL || "https://github.com"
  const ok = process.env.UPDATE_OUTCOME === "success"

  const payload = {
    updateId: process.env.UPDATE_ID,
    status: ok ? "ready" : "failed",
    groupId: ok ? readGroupId() : null,
    error: ok ? null : "eas update failed. Check the workflow run log for details.",
    workflowRunUrl: repo && runId ? serverUrl + "/" + repo + "/actions/runs/" + runId : null,
  }
  const body = JSON.stringify(payload)
  console.log("Reporting update result:", body)
  // Saved first: if the post below fails, Tendril reads it from the run's artifact instead.
  fs.writeFileSync("tendril-report.json", body)

  if (!secret) {
    console.error("PUBLISH_WEBHOOK_SECRET is not set")
    process.exit(1)
  }
  const timestamp = Math.floor(Date.now() / 1000)
  const hmac = crypto.createHmac("sha256", secret).update(timestamp + "." + body).digest("hex")
  const res = await fetch(WEBHOOK_URL, {
    method: "POST",
    headers: { "content-type": "application/json", "x-publish-signature": "t=" + timestamp + ",v1=" + hmac },
    body,
  })
  console.log("Webhook response:", res.status, await res.text())
}

main().catch((e) => {
  console.error("Failed to report the update:", e)
  process.exit(1)
})
`
}
