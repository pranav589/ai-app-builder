import { describe, expect, it } from "vitest"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import type { AccessSetting, DataField, NotifyRule } from "@app/shared/app-runtime/data-model-types"
import { describeNotifyRule, notifyRuleProblems, parseNotifyRules } from "@app/shared/app-runtime/notify-rule"
import { dataFromManifest } from "@app/shared/manifest/compile"
import { validateManifest, type AppManifest } from "@app/shared/manifest/schema"

const collection = (name: string, access: AccessSetting | undefined, fields: DataField[]) => ({ name, access, fields })
const photos = collection("photos", "shared", [{ name: "caption", type: "string" }])
const likes = collection("likes", "shared", [
  { name: "photo", type: "relation", to: "photos" },
  { name: "note", type: "string" },
  { name: "at", type: "date" },
  { name: "liked", type: "boolean" },
  { name: "status", type: "enum", options: ["new", "seen"] },
])
const all = [photos, likes]
const rule: NotifyRule = { on: "create", to: ["photo.ownerId"], title: "{actor} liked your photo" }
const problems = (over: Partial<NotifyRule>, c = likes, among = all) => notifyRuleProblems({ ...rule, ...over }, c, among).join(" ")

describe("notify rules", () => {
  it("that can work have no problems", () => {
    expect(problems({})).toBe("")
    expect(problems({ when: { field: "liked", becomes: true, mutual: true }, openId: "photo" })).toBe("")
    expect(problems({ on: "update", to: ["ownerId"], when: { field: "status", becomes: "seen" }, title: "{note} is {status}" })).toBe("")
  })

  it("must lead to a person other than the one acting", () => {
    expect(problems({ to: ["photo"] })).toContain(`"to" has "photo"`)
    expect(problems({ to: ["note.ownerId"] })).toContain(`"to" has "note.ownerId"`)
    expect(problems({ to: ["ownerId"] })).toContain("must go through a relation")
  })

  it("need accounts, and a change to watch for on update", () => {
    const open = all.map((c) => ({ ...c, access: undefined }))
    expect(problems({}, open[1], open)).toContain("sign in")
    expect(problems({ on: "update" })).toContain("every edit would notify")
  })

  it("need a condition that can be true", () => {
    expect(problems({ when: { field: "nope", becomes: 1 } })).toContain("not a field")
    expect(problems({ when: { field: "liked", becomes: "true" } })).toContain("must be a boolean")
    expect(problems({ when: { field: "status", becomes: "done" } })).toContain("one of: new, seen")
    expect(problems({ when: { field: "status" } })).toContain(`needs "becomes"`)
    expect(problems({ to: ["photo.ownerId", "ownerId"], when: { mutual: true } })).toContain("exactly one")
  })

  it("show only fields that read well and that the person notified may read", () => {
    expect(problems({ title: "{missing}" })).toContain("{missing}")
    expect(problems({ title: "{at}" })).toContain("a date field")
    const secret = { ...likes, access: "private" as const }
    expect(problems({ body: "{note}" }, secret, [photos, secret])).toContain("isn't allowed to read")
    expect(problems({ on: "update", to: ["ownerId"], when: { field: "status" }, body: "{note}" }, secret, [photos, secret])).not.toContain("allowed")
  })

  it("can tell a group's members, where only they read the collection", () => {
    const access = { read: { member: "memberships.group" }, create: { member: "memberships.group" }, update: "owner", delete: "owner" } as const
    const group: DataField = { name: "group", type: "relation", to: "groups" }
    const messages = collection("messages", access, [group, { name: "text", type: "text" }])
    const chat = [collection("groups", { ...access, create: "signedIn" }, []), collection("memberships", "private", [group]), messages]
    const told = { to: ["members"], title: "{actor}", body: "{text}" }
    expect(problems(told, messages, chat)).toBe("")
    expect(problems({ ...told, to: ["group.ownerId"] }, messages, chat)).toContain("isn't allowed to read")
    expect(problems({ ...told, when: { mutual: true } }, messages, chat)).toContain("exactly one")
    expect(problems({ to: ["members"] })).toContain("not read by a group's members")
    expect(describeNotifyRule({ ...rule, ...told }, "messages")).toBe("When someone adds to messages, everyone in the group gets “someone”.")
  })

  it("from the AI are cleaned when they can work and dropped when they can't", () => {
    expect(parseNotifyRules([{ ...rule, junk: 1, body: " " }, { ...rule, to: ["nobody.ownerId"] }, "x", { ...rule, title: "a\u0000b" }], likes, all)).toEqual([rule, { ...rule, title: "a b" }])
    expect(parseNotifyRules(rule, likes, all)).toEqual([])
    expect(parseNotifyRules([rule, rule, rule, rule], likes, all)).toHaveLength(3)
  })

  it("survive normalizing, until the relation they need is broken", () => {
    const raw = (to: string) => ({ collections: [{ name: "photos", access: "shared", fields: [] }, { name: "likes", access: "shared", fields: [{ name: "photo", type: "relation", to }], notify: [rule] }] })
    expect(normalizeDataModel(raw("photos"), "h").collections[1].notify).toEqual([rule])
    expect(normalizeDataModel(raw("gone"), "h").collections[1].notify).toBeUndefined()
  })
})

describe("notify rules in a manifest", () => {
  const manifest = (notify: NotifyRule) =>
    ({
      schemaVersion: 1,
      app: { name: "Photos", slug: "photos" },
      screens: {
        feed: { title: "Feed", presentation: "stack" },
        "photo-detail": { title: "Photo", presentation: "stack", collection: "photos", params: { id: "string" } },
        "photo-crop": { title: "Crop", presentation: "stack", params: { id: "string", size: "number" } },
      },
      navigation: { tabs: [], initial: "feed" },
      collections: {
        photos: { label: "Photos", access: "shared", fields: { caption: { type: "string" } }, seed: [] },
        likes: { label: "Likes", access: "shared", fields: { photo: { type: "relation", to: "photos" } }, seed: [], notify: [notify] },
      },
    }) as unknown as AppManifest
  const codes = (over: Partial<NotifyRule>) => validateManifest(manifest({ ...rule, ...over })).diagnostics.map((d) => d.code)

  it("must open a screen with the id it expects", () => {
    expect(codes({ opens: "photo-detail", openId: "photo" })).toEqual([])
    expect(codes({ opens: "feed" })).toEqual([])
    expect(codes({ opens: "photo-detail" })).toEqual(["notify_screen"])
    expect(codes({ opens: "photo-crop", openId: "photo" })).toEqual(["notify_screen"])
    expect(codes({ opens: "nowhere" })).toEqual(["notify_screen"])
  })

  it("are checked like the rest of it, and reach the data model with a tap that opens what they are about", () => {
    expect(codes({ to: ["ownerId"] })).toEqual(["notify_rule"])
    expect(dataFromManifest(undefined, manifest(rule)).collections.find((c) => c.name === "likes")?.notify).toEqual([{ ...rule, opens: "photo-detail", openId: "photo" }])
  })
})

describe("describeNotifyRule", () => {
  it("says who is told what, and when, in words a creator reads", () => {
    expect(describeNotifyRule({ on: "create", to: ["photo.ownerId"], title: "{actor} liked your photo" }, "likes")).toBe("When someone adds to likes, the photo's owner gets “someone liked your photo”.")
    expect(describeNotifyRule({ on: "create", to: ["profile.ownerId"], when: { mutual: true }, title: "It's a match!" }, "swipes")).toBe("When someone adds to swipes, and it goes both ways, the profile's owner gets “It's a match!”.")
    expect(describeNotifyRule({ on: "update", to: ["ownerId"], when: { field: "status", becomes: "confirmed" }, title: "Booking confirmed" }, "bookings")).toBe("When someone changes status in bookings to confirmed, its owner gets “Booking confirmed”.")
  })
})
