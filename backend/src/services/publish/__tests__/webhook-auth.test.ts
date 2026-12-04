import { afterEach, beforeEach, describe, expect, it } from "vitest"
import {
  createPublishWebhookSignature,
  projectWebhookSecret,
  readSignedReport,
  verifyPublishWebhookSignature,
} from "../webhook-auth"

describe("webhook-auth", () => {
  const originalEnv = process.env.PUBLISH_WEBHOOK_SECRET
  const testSecret = "test_publish_secret_1234567890abcdef"

  beforeEach(() => {
    process.env.PUBLISH_WEBHOOK_SECRET = testSecret
  })

  afterEach(() => {
    process.env.PUBLISH_WEBHOOK_SECRET = originalEnv
  })

  const key = (projectId: string) => projectWebhookSecret(projectId) as string

  it("derives a distinct key per project and never exposes the server secret", () => {
    expect(key("p1")).not.toBe(key("p2"))
    expect(key("p1")).not.toBe(testSecret)
    expect(key("p1")).toBe(key("p1"))
  })

  it("has no key when the server secret is not configured", () => {
    delete process.env.PUBLISH_WEBHOOK_SECRET
    expect(projectWebhookSecret("p1")).toBeUndefined()
    expect(verifyPublishWebhookSignature("{}", "t=1,v1=00", "p1")).toBe(false)
  })

  it("verifies a valid signature successfully", () => {
    const body = JSON.stringify({ buildId: "b1", status: "ready" })
    const sig = createPublishWebhookSignature(body, key("p1"))
    expect(verifyPublishWebhookSignature(body, sig, "p1")).toBe(true)
  })

  it("rejects a signature made with another project's key", () => {
    const body = JSON.stringify({ buildId: "b1", status: "ready" })
    const sig = createPublishWebhookSignature(body, key("p2"))
    expect(verifyPublishWebhookSignature(body, sig, "p1")).toBe(false)
  })

  it("rejects a signature made with the server-wide secret itself", () => {
    const body = JSON.stringify({ buildId: "b1", status: "ready" })
    const sig = createPublishWebhookSignature(body, testSecret)
    expect(verifyPublishWebhookSignature(body, sig, "p1")).toBe(false)
  })

  it("fails verification if the body was altered", () => {
    const body = JSON.stringify({ buildId: "b1", status: "ready" })
    const sig = createPublishWebhookSignature(body, key("p1"))
    const alteredBody = JSON.stringify({ buildId: "b1", status: "failed" })
    expect(verifyPublishWebhookSignature(alteredBody, sig, "p1")).toBe(false)
  })

  it("fails verification if header is expired beyond tolerance", () => {
    const body = JSON.stringify({ buildId: "b1", status: "ready" })
    const oldTimestamp = Math.floor(Date.now() / 1000) - 400
    const sig = createPublishWebhookSignature(body, key("p1"), oldTimestamp)
    expect(verifyPublishWebhookSignature(body, sig, "p1", 300)).toBe(false)
  })

  it("fails verification if header is missing or malformed", () => {
    const body = JSON.stringify({ buildId: "b1" })
    expect(verifyPublishWebhookSignature(body, null, "p1")).toBe(false)
    expect(verifyPublishWebhookSignature(body, "", "p1")).toBe(false)
    expect(verifyPublishWebhookSignature(body, "malformed", "p1")).toBe(false)
  })
})

describe("readSignedReport", () => {
  process.env.PUBLISH_WEBHOOK_SECRET = "test_publish_secret_1234567890abcdef"
  const row = { id: "s1", projectId: "p1" }
  const load = async (id: string) => (id === "s1" ? row : null)
  const raw = JSON.stringify({ submissionId: "s1", status: "submitted" })
  const sign = (body: string, projectId = "p1") => createPublishWebhookSignature(body, projectWebhookSecret(projectId)!)

  it("returns the row and payload for a report signed with the row's project key", async () => {
    await expect(readSignedReport(raw, sign(raw), "submissionId", load)).resolves.toEqual({ row, payload: { submissionId: "s1", status: "submitted" } })
  })

  it("answers an unknown id, another project's key, or no signature as a bad signature", async () => {
    const unknown = JSON.stringify({ submissionId: "nope" })
    await expect(readSignedReport(unknown, sign(unknown), "submissionId", load)).rejects.toMatchObject({ status: 401 })
    await expect(readSignedReport(raw, sign(raw, "p2"), "submissionId", load)).rejects.toMatchObject({ status: 401 })
    await expect(readSignedReport(raw, null, "submissionId", load)).rejects.toMatchObject({ status: 401 })
  })

  it("rejects bad JSON and a missing id as bad requests", async () => {
    await expect(readSignedReport("{", "t=1,v1=x", "submissionId", load)).rejects.toMatchObject({ status: 400 })
    await expect(readSignedReport("{}", "t=1,v1=x", "submissionId", load)).rejects.toMatchObject({ status: 400, message: "Missing submissionId" })
  })
})
