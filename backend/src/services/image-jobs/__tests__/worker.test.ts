import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  claimDueJobs: vi.fn(),
  failTimedOutJobs: vi.fn(),
  markDone: vi.fn(),
  markFailed: vi.fn(),
  retryAt: vi.fn(),
  generateImage: vi.fn(),
  uploadToImageKit: vi.fn(),
  saveGeneratedImage: vi.fn(),
  projectsReadyToCharge: vi.fn(),
  chargeProjectPhotos: vi.fn(),
}))

class FakeQuotaError extends Error {}

vi.mock("../queue", () => ({
  claimDueJobs: m.claimDueJobs,
  failTimedOutJobs: m.failTimedOutJobs,
  markDone: m.markDone,
  markFailed: m.markFailed,
  retryAt: m.retryAt,
  projectsReadyToCharge: m.projectsReadyToCharge,
  MAX_ATTEMPTS: 3,
  GENERATED_FOLDER: "/appforge/generated",
  generatedFileName: (id: string) => `${id}.jpg`,
  generatedImageUrl: (id: string) => `https://ik.imagekit.io/x/appforge/generated/${id}.jpg?tr=w-800,q-80`,
  imageQueueEnabled: () => true,
}))
vi.mock("@/lib/imagekit/generate", () => ({ generateImage: m.generateImage, ImageQuotaError: FakeQuotaError, SEED_PHOTO_STYLE: "natural light" }))
vi.mock("@/lib/imagekit", () => ({ uploadToImageKit: m.uploadToImageKit }))
vi.mock("@/lib/image-library", () => ({ saveGeneratedImage: m.saveGeneratedImage }))
vi.mock("../../credits/credits.service", () => ({ chargeProjectPhotos: m.chargeProjectPhotos }))

const { nextQuotaReset, startImageWorker } = await import("../worker")

const job = (attempts: number, id = "gen_1") => ({ id, projectId: "p1", description: "flat white, cup", category: "coffee", attempts })
const settle = () => new Promise((r) => setTimeout(r, 20))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "Date"] })
  for (const f of Object.values(m)) f.mockReset()
  m.failTimedOutJobs.mockResolvedValue(0)
  m.markDone.mockResolvedValue(undefined)
  m.markFailed.mockResolvedValue(undefined)
  m.retryAt.mockResolvedValue(undefined)
  m.saveGeneratedImage.mockResolvedValue(undefined)
  m.generateImage.mockResolvedValue({ bytes: Buffer.from("img"), paid: false, costInr: 0 })
  m.projectsReadyToCharge.mockResolvedValue([])
  m.chargeProjectPhotos.mockResolvedValue(0)
  m.uploadToImageKit.mockResolvedValue({ url: "u", fileId: "fid", name: "gen_1.jpg" })
})
afterEach(() => vi.useRealTimers())

describe("nextQuotaReset", () => {
  it("is one minute past the next 00:00 UTC", () => {
    expect(nextQuotaReset(Date.UTC(2026, 11, 11, 15, 30)).toISOString()).toBe("2026-12-12T00:01:00.000Z")
    expect(nextQuotaReset(Date.UTC(2026, 11, 31, 23, 59)).toISOString()).toBe("2027-01-01T00:01:00.000Z")
  })
})

// The worker is a module singleton (one start, one pause state), so these run in order against it.
describe("image worker", () => {
  it("generates, uploads to the exact pre-assigned path, saves to the library and marks the job done", async () => {
    m.claimDueJobs.mockResolvedValueOnce([job(1)]).mockResolvedValue([])
    startImageWorker()
    await settle()

    expect(m.generateImage).toHaveBeenCalledWith("flat white, cup, natural light")
    expect(m.uploadToImageKit).toHaveBeenCalledWith(expect.objectContaining({ fileName: "gen_1.jpg", folder: "/appforge/generated", uniqueFileName: false }))
    expect(m.saveGeneratedImage).toHaveBeenCalledWith({ jobId: "gen_1", imagekitFileId: "fid", url: "https://ik.imagekit.io/x/appforge/generated/gen_1.jpg?tr=w-800,q-80", description: "flat white, cup", category: "coffee" })
    expect(m.markDone).toHaveBeenCalledWith("gen_1", { paid: false, costInr: null })
  })

  it("records a paid photo and what it cost when the job is done", async () => {
    m.generateImage.mockResolvedValue({ bytes: Buffer.from("img"), paid: true, costInr: 0.65 })
    m.claimDueJobs.mockResolvedValueOnce([job(1, "a")]).mockResolvedValue([])
    const { wakeImageWorker } = await import("../worker")
    wakeImageWorker()
    await settle()

    expect(m.markDone).toHaveBeenCalledWith("a", { paid: true, costInr: 0.65 })
  })

  it("charges each project whose photos are all finished, from what the database records", async () => {
    m.projectsReadyToCharge.mockResolvedValueOnce(["p1", "p2"]).mockResolvedValue([])
    m.chargeProjectPhotos.mockRejectedValueOnce(new Error("db down"))
    m.claimDueJobs.mockResolvedValue([])
    const { wakeImageWorker } = await import("../worker")
    wakeImageWorker()
    await settle()

    expect(m.chargeProjectPhotos).toHaveBeenCalledWith("p1")
    expect(m.chargeProjectPhotos).toHaveBeenCalledWith("p2")
  })

  it("retries a failure later and gives up after the last attempt", async () => {
    m.generateImage.mockRejectedValue(new Error("boom"))
    m.claimDueJobs.mockResolvedValueOnce([job(1, "a"), job(3, "b")]).mockResolvedValue([])
    const { wakeImageWorker } = await import("../worker")
    wakeImageWorker()
    await settle()

    expect(m.retryAt).toHaveBeenCalledWith("a", expect.any(Date), "boom")
    expect(m.markFailed).toHaveBeenCalledWith("b", "boom")
    expect(m.markDone).not.toHaveBeenCalled()
  })

  it("holds a job until the daily reset on a quota error, without using up an attempt, and stops claiming", async () => {
    m.generateImage.mockRejectedValue(new FakeQuotaError("daily"))
    m.claimDueJobs.mockResolvedValueOnce([job(1, "q")]).mockResolvedValue([job(1, "later")])
    const { wakeImageWorker } = await import("../worker")
    wakeImageWorker()
    await settle()

    expect(m.retryAt).toHaveBeenCalledWith("q", expect.any(Date), "daily", true)
    expect(m.markFailed).not.toHaveBeenCalled()
    const claimsBefore = m.claimDueJobs.mock.calls.length
    wakeImageWorker()
    await settle()
    expect(m.claimDueJobs.mock.calls.length).toBe(claimsBefore)
  })

  it("fails jobs past the timeout on every tick, even while paused for the daily reset", async () => {
    const { wakeImageWorker } = await import("../worker")
    const claimsBefore = m.claimDueJobs.mock.calls.length
    m.failTimedOutJobs.mockResolvedValue(2)
    wakeImageWorker()
    await settle()

    expect(m.failTimedOutJobs).toHaveBeenCalled()
    expect(m.claimDueJobs.mock.calls.length).toBe(claimsBefore)
  })
})
