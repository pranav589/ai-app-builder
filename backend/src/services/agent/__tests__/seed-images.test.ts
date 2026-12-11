import { describe, expect, it, vi, beforeEach } from "vitest"
import type { DataModel } from "@app/shared/app-runtime/data-model"
import type { LiveRun } from "@/lib/agent/registry"

const { findLibraryImage, findLibraryImageByDescription, recordMiss, enqueueImageJobs, wakeImageWorker, queue } = vi.hoisted(() => ({
  findLibraryImage: vi.fn(),
  findLibraryImageByDescription: vi.fn(),
  recordMiss: vi.fn(),
  enqueueImageJobs: vi.fn(),
  wakeImageWorker: vi.fn(),
  queue: { enabled: true, max: 40, n: 0 },
}))

vi.mock("@/lib/image-library", () => ({
  findLibraryImage,
  findLibraryImageByDescription,
  recordMiss,
  isPortrait: (d: string) => /^portrait headshot/i.test(d),
}))
vi.mock("@/lib/image-jobs", () => ({
  enqueueImageJobs,
  wakeImageWorker,
  generatedImageUrl: (id: string) => `https://ik.imagekit.io/x/appforge/generated/${id}.jpg?tr=w-800,q-80`,
  imageQueueEnabled: () => queue.enabled,
  newImageJobId: () => `gen_${++queue.n}`,
  get MAX_JOBS_PER_BUILD() {
    return queue.max
  },
}))

const { fillSeedImages } = await import("@/lib/agent/seed-images")

const run = { projectId: "proj1", emit: vi.fn() } as unknown as LiveRun

const baseData = (): DataModel => ({
  hash: "h",
  settings: {},
  user: { name: "Alex", email: "alex@example.com" },
  collections: [
    {
      name: "products",
      label: "Products",
      category: "shoes",
      fields: [
        { name: "name", type: "string" },
        { name: "photo", type: "image" },
      ],
      seed: [
        { id: "p1", name: "Runner Pro Low", photo: "" },
        { id: "p2", name: "Trail Max", photo: "" },
        { id: "p3", name: "Already set", photo: "https://images.pexels.com/x/already.jpg" },
      ],
    },
  ],
})

const described = (): DataModel => {
  const d = baseData()
  d.collections[0].seed = [
    { id: "p1", name: "Runner Pro Low", photo: "running shoes, white on a plain background" },
    { id: "p2", name: "Trail Max", photo: "trail shoes, muddy forest path" },
    { id: "p3", name: "Already set", photo: "https://images.pexels.com/x/already.jpg" },
  ]
  return d
}

beforeEach(() => {
  for (const f of [findLibraryImage, findLibraryImageByDescription, recordMiss, enqueueImageJobs, wakeImageWorker]) f.mockReset()
  queue.enabled = true
  queue.max = 40
  queue.n = 0
})

describe("fillSeedImages with blank fields", () => {
  it("uses image library when a match is found", async () => {
    findLibraryImage.mockImplementation(async (subject: string) => ({
      id: `lib_${subject}`,
      url: `https://ik.imagekit.io/library/${encodeURIComponent(subject)}.jpg`,
    }))

    const out = await fillSeedImages(baseData())
    const seed = out.collections[0].seed
    expect(seed[0].photo).toBe("https://ik.imagekit.io/library/Runner%20Pro%20Low.jpg")
    expect(seed[1].photo).toBe("https://ik.imagekit.io/library/Trail%20Max.jpg")
    expect(seed[2].photo).toBe("https://images.pexels.com/x/already.jpg")
    expect(findLibraryImage).toHaveBeenCalledTimes(2)
    expect(findLibraryImage).toHaveBeenCalledWith("Runner Pro Low", "Products", expect.anything(), "shoes")
    expect(recordMiss).not.toHaveBeenCalled()
  })

  it("searches by the title or name, not whichever string field the record lists first", async () => {
    findLibraryImage.mockResolvedValue(null)
    const data = baseData()
    data.collections[0].seed = [{ id: "f1", cast: "Amy Adams", title: "Arrival", photo: "" }]

    await fillSeedImages(data)
    expect(findLibraryImage).toHaveBeenCalledWith("Arrival", "Products", expect.anything(), "shoes")
  })

  it("records a miss and leaves the field blank, without queueing, when the library returns nothing", async () => {
    findLibraryImage.mockResolvedValue(null)

    const out = await fillSeedImages(baseData(), run)
    const seed = out.collections[0].seed
    expect(seed[0].photo).toBe("")
    expect(seed[1].photo).toBe("")
    expect(recordMiss).toHaveBeenCalledWith("Runner Pro Low Products", "Products", "Runner Pro Low")
    expect(recordMiss).toHaveBeenCalledWith("Trail Max Products", "Products", "Trail Max")
    expect(enqueueImageJobs).not.toHaveBeenCalled()
  })

  it("still leaves the field blank if recordMiss rejects", async () => {
    findLibraryImage.mockResolvedValue(null)
    recordMiss.mockRejectedValue(new Error("db down"))

    const out = await fillSeedImages(baseData())
    expect(out.collections[0].seed[0].photo).toBe("")
  })

  it("leaves a field blank when the search throws, without failing the build", async () => {
    findLibraryImage.mockRejectedValue(new Error("library boom"))

    const out = await fillSeedImages(baseData())
    expect(out.collections[0].seed[0].photo).toBe("")
    expect(out.collections[0].seed[1].photo).toBe("")
  })

  it("skips collections with no image field entirely", async () => {
    const data: DataModel = {
      ...baseData(),
      collections: [{ name: "tags", label: "Tags", fields: [{ name: "name", type: "string" }], seed: [{ id: "t1", name: "Sale" }] }],
    }
    const out = await fillSeedImages(data)
    expect(out).toBe(data)
    expect(findLibraryImage).not.toHaveBeenCalled()
    expect(recordMiss).not.toHaveBeenCalled()
  })
})

describe("fillSeedImages with described fields", () => {
  it("uses a library match and queues nothing", async () => {
    findLibraryImageByDescription.mockImplementation(async (d: string) => ({ id: d, url: `https://ik.imagekit.io/library/${d.split(",")[0].replace(/ /g, "-")}.jpg` }))

    const out = await fillSeedImages(described(), run)
    const seed = out.collections[0].seed
    expect(seed[0].photo).toBe("https://ik.imagekit.io/library/running-shoes.jpg")
    expect(seed[2].photo).toBe("https://images.pexels.com/x/already.jpg")
    expect(findLibraryImageByDescription).toHaveBeenCalledWith("running shoes, white on a plain background", expect.anything(), "shoes")
    expect(findLibraryImage).not.toHaveBeenCalled()
    expect(enqueueImageJobs).not.toHaveBeenCalled()
  })

  it("queues a job on a miss and hands the app the photo's final URL straight away", async () => {
    findLibraryImageByDescription.mockResolvedValue(null)
    enqueueImageJobs.mockResolvedValue(undefined)

    const out = await fillSeedImages(described(), run)
    const seed = out.collections[0].seed
    expect(seed[0].photo).toBe("https://ik.imagekit.io/x/appforge/generated/gen_1.jpg?tr=w-800,q-80")
    expect(seed[1].photo).toBe("https://ik.imagekit.io/x/appforge/generated/gen_2.jpg?tr=w-800,q-80")
    expect(seed[2].photo).toBe("https://images.pexels.com/x/already.jpg")
    expect(enqueueImageJobs).toHaveBeenCalledWith("proj1", [
      { id: "gen_1", description: "running shoes, white on a plain background", category: "shoes" },
      { id: "gen_2", description: "trail shoes, muddy forest path", category: "shoes" },
    ])
    expect(wakeImageWorker).toHaveBeenCalled()
    expect(recordMiss).toHaveBeenCalledWith("running shoes, white on a plain background", "Products", "Runner Pro Low")
  })

  it("never queues a portrait: a miss stays blank so the app shows initials", async () => {
    findLibraryImageByDescription.mockResolvedValue(null)
    const data = described()
    data.collections[0].seed = [{ id: "u1", name: "Dana", photo: "portrait headshot, female" }]

    const out = await fillSeedImages(data, run)
    expect(out.collections[0].seed[0].photo).toBe("")
    expect(enqueueImageJobs).not.toHaveBeenCalled()
  })

  it("queues at most MAX_JOBS_PER_BUILD and blanks the rest", async () => {
    findLibraryImageByDescription.mockResolvedValue(null)
    enqueueImageJobs.mockResolvedValue(undefined)
    queue.max = 1

    const out = await fillSeedImages(described(), run)
    const photos = out.collections[0].seed.map((r) => r.photo)
    expect(photos.filter((p) => String(p).includes("/generated/"))).toHaveLength(1)
    expect(photos.filter((p) => p === "")).toHaveLength(1)
    expect(enqueueImageJobs.mock.calls[0][1]).toHaveLength(1)
  })

  it("does not queue without a project, or without the renderer and host configured", async () => {
    findLibraryImageByDescription.mockResolvedValue(null)
    const noProject = await fillSeedImages(described())
    expect(noProject.collections[0].seed[0].photo).toBe("")

    queue.enabled = false
    const disabled = await fillSeedImages(described(), run)
    expect(disabled.collections[0].seed[0].photo).toBe("")
    expect(enqueueImageJobs).not.toHaveBeenCalled()
  })

  it("leaves no description and no dead URL behind when queueing fails", async () => {
    findLibraryImageByDescription.mockResolvedValue(null)
    enqueueImageJobs.mockRejectedValue(new Error("db down"))

    const out = await fillSeedImages(described(), run)
    expect(out.collections[0].seed.map((r) => r.photo)).toEqual(["", "", "https://images.pexels.com/x/already.jpg"])
    expect(wakeImageWorker).not.toHaveBeenCalled()
  })

  it("never lets a description through when the search throws", async () => {
    findLibraryImageByDescription.mockRejectedValue(new Error("boom"))

    const out = await fillSeedImages(described(), run)
    expect(out.collections[0].seed.map((r) => r.photo)).toEqual(["", "", "https://images.pexels.com/x/already.jpg"])
  })
})
