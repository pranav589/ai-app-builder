import { describe, expect, it } from "vitest"
import type { NotifyRule } from "@app/shared/app-runtime/data-model-types"
import { fitNotifyToScreens } from "@app/shared/manifest/push"
import type { AppManifest } from "@app/shared/manifest/schema"

const likeFields = [{ name: "photo", type: "relation", to: "photos" }, { name: "note", type: "string" }]
const screens: AppManifest["screens"] = {
  feed: { title: "Feed", presentation: "tab", icon: "home-outline" },
  "photo-detail": { title: "Photo", presentation: "stack", params: { id: "string" }, collection: "photos" },
  "like-detail": { title: "Like", presentation: "stack", params: { id: "string" }, collection: "likes" },
  "user-detail": { title: "Person", presentation: "stack", params: { id: "string" }, collection: "people" },
}
const like = (more: Partial<NotifyRule>): NotifyRule => ({ on: "create", to: ["photo.ownerId"], title: "{actor} liked your photo", ...more })
const fit = (rule: NotifyRule) => fitNotifyToScreens([rule], likeFields, "likes", screens)[0]

describe("fitNotifyToScreens", () => {
  it("keeps a tap that already hands the screen the right record", () => {
    expect(fit(like({ opens: "photo-detail", openId: "photo" }))).toEqual(like({ opens: "photo-detail", openId: "photo" }))
    expect(fit(like({ opens: "like-detail" }))).toEqual(like({ opens: "like-detail" }))
    expect(fit(like({ opens: "feed" }))).toEqual(like({ opens: "feed" }))
  })

  it("points the id at the relation that leads to the screen's collection", () => {
    expect(fit(like({ opens: "photo-detail" }))).toEqual(like({ opens: "photo-detail", openId: "photo" }))
    expect(fit(like({ opens: "like-detail", openId: "photo" }))).toEqual(like({ opens: "like-detail" }))
  })

  it("without a tap, opens the detail screen of what the person told owns, found by its name when undeclared", () => {
    expect(fit(like({}))).toEqual(like({ opens: "photo-detail", openId: "photo" }))
    const named: AppManifest["screens"] = { feed: screens.feed, "photo-detail": { title: "Photo", presentation: "stack", params: { id: "string" } } }
    expect(fitNotifyToScreens([like({})], likeFields, "likes", named)[0]).toEqual(like({ opens: "photo-detail", openId: "photo" }))
    expect(fitNotifyToScreens([like({})], likeFields, "likes", { feed: screens.feed })[0]).toEqual(like({}))
    // The comments of a photo are about photos too, but the photo itself is what a like opens.
    const withComments: AppManifest["screens"] = { ...screens, comments: { title: "Comments", presentation: "stack", params: { id: "string" }, collection: "photos" } }
    expect(fitNotifyToScreens([like({})], likeFields, "likes", withComments)[0]).toEqual(like({ opens: "photo-detail", openId: "photo" }))
    expect(fit({ on: "update", to: ["ownerId"], when: { field: "note" }, title: "Updated" })).toEqual({ on: "update", to: ["ownerId"], when: { field: "note" }, title: "Updated", opens: "like-detail" })
  })

  it("drops a tap no record of the rule can open, and keeps the push", () => {
    expect(fit(like({ opens: "user-detail", openId: "photo" }))).toEqual(like({}))
    expect(fit(like({ opens: "missing-screen" }))).toEqual(like({}))
  })
})
