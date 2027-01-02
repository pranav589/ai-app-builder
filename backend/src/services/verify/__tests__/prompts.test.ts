import { restClient } from "../../app-project/rest-client"
import { describe, expect, it } from "vitest"
import { appFeatureRules, TECH_RULES } from "@/lib/agent/prompts"
import { CONVERSION_INSTRUCTIONS, conversionPrompt } from "@/lib/verify/conversion-prompts"
import { SCREEN_CODER_INSTRUCTIONS, VERIFIED_CODER_INSTRUCTIONS, verifiedEditPrompt, verifiedNewScreenPrompt } from "@/lib/verify/prompts"
import { emptyDataModel } from "@app/shared/app-runtime/data-model"
import type { AppManifest } from "@app/shared/manifest/schema"

const manifest: AppManifest = { schemaVersion: 1, app: { name: "A", slug: "a" }, screens: {}, navigation: { tabs: [], initial: "home" }, collections: {}, allowedPackages: [] }
const data = emptyDataModel()
const HOOKS = '- import { usePosts, usePost } from "@/hooks/usePosts": usePosts() -> { items }'
const newScreen = (...args: Parameters<typeof verifiedNewScreenPrompt>) => verifiedNewScreenPrompt(...args).join("\n")

describe("the app's style in an edit's prompt", () => {
  it("gives the rule for writing it only when kit/style.ts is what is being changed", () => {
    const edit = verifiedEditPrompt("make the buttons pill-shaped", [{ path: "kit/style.ts", code: "export const STYLE = {}" }], { manifest, components: "", data })
    expect(edit).toContain("This app's style")
    expect(edit).toContain('<current path="kit/style.ts">')
    expect(verifiedEditPrompt("x", [{ path: "app/home.tsx", code: "" }], { manifest, components: "", data })).not.toContain("This app's style")
  })
})

describe("the tab bar in an edit's prompt", () => {
  const withTabs = { ...manifest, navigation: { ...manifest.navigation, tabs: ["feed", "profile"] } }
  const prompt = (m: typeof manifest, tabBar?: "own" | "native") => verifiedEditPrompt("x", [], { manifest: m, components: "", data, tabBar })

  it("gives its rules only when the request may be about it, saying which bar the app has now", () => {
    expect(prompt(withTabs)).not.toContain("# The bottom tab bar")
    expect(prompt(withTabs, "native")).toContain("uses the phone's native tab bar")
    expect(prompt(withTabs, "own")).toContain("To go back to the phone's native bar, delete it")
  })

  it("offers no bar to an app without bottom tabs", () => {
    expect(prompt({ ...withTabs, navigation: { ...withTabs.navigation, drawer: true } }, "native")).toContain("no bottom tab bar")
  })
})

describe("what a new screen is told", () => {
  const plain = { tasks: { label: "Tasks", fields: { title: { type: "string" as const } }, seed: [] } }

  it("leaves out how to change the app and the features it may not have", () => {
    for (const text of ["# Changing the data", "# The manifest", "patch_manifest", "ask_question", "REMINDERS (", "usePay()", "Lottie"]) {
      expect(VERIFIED_CODER_INSTRUCTIONS).toContain(text)
      expect(SCREEN_CODER_INSTRUCTIONS).not.toContain(text)
    }
    for (const text of ["# The component kit", "# Consistency across screens", "# Layout examples", "MOTION (", "FORMATTING ("]) expect(SCREEN_CODER_INSTRUCTIONS).toContain(text)
  })

  it("gets a feature's rules when the app has it, from its data or from what the plan says", () => {
    expect(appFeatureRules(plain, "A list of tasks")).toBe("")
    expect(appFeatureRules(plain, "Remind me of each task")).toContain("REMINDERS (")
    expect(appFeatureRules({ tasks: { ...plain.tasks, fields: { ...plain.tasks.fields, code: { type: "string" } } } }, "")).toContain("Joining by a code (")
    expect(appFeatureRules(plain, "Today's weather")).toContain("ANIMATIONS (")
    expect(appFeatureRules({ tasks: { ...plain.tasks, payment: { amount: "price", paidField: "paidAt" } as never } }, "")).toContain("usePay()")
    expect(appFeatureRules({ tasks: { ...plain.tasks, access: { read: { member: "memberships.group" }, create: "signedIn", update: "owner", delete: "owner" } } }, "")).toContain("never create a group from a code")
  })
})

describe("the data hooks in the coder's prompts", () => {
  it("lists the app's hooks in an edit and in a new screen, and says nothing for an app with none", () => {
    const edit = verifiedEditPrompt("x", [], { manifest, components: "", data, hooks: HOOKS })
    expect(edit).toContain("Data hooks")
    expect(edit).toContain('"@/hooks/usePosts"')
    expect(verifiedEditPrompt("x", [], { manifest, components: "", data })).not.toContain("Data hooks")

    const spec = { id: "feed", name: "Feed", purpose: "p", keyElements: [], navigatesTo: [], presentation: "tab" as const }
    const screen = newScreen(spec, "feed", "app/(tabs)/feed.tsx", { manifest, data, hooks: HOOKS, components: {}, motion: "subtle" })
    expect(screen).toContain('"@/hooks/usePosts"')
    expect(newScreen(spec, "feed", "app/(tabs)/feed.tsx", { manifest, data, components: {}, motion: "subtle" })).not.toContain("Data hooks")
  })

  it("hands a new screen the app's art direction and its layout archetype, and omits both for an older plan", () => {
    const spec = { id: "feed", name: "Feed", purpose: "p", keyElements: [], navigatesTo: [], presentation: "tab" as const, layout: "hero-feed" as const }
    const design = { style: "Warm editorial", typography: "Serif titles", signature: "tall rounded image cards", elevation: "lifted" as const }
    const withBrief = newScreen(spec, "feed", "app/(tabs)/feed.tsx", { manifest, data, components: {}, motion: "subtle", design })
    expect(withBrief).toContain("tall rounded image cards")
    expect(withBrief).toContain("Layout: hero-feed")
    expect(withBrief).toContain("layered shadows")

    const plain = newScreen({ ...spec, layout: undefined }, "feed", "app/(tabs)/feed.tsx", { manifest, data, components: {}, motion: "subtle" })
    expect(plain).not.toContain("art direction")
    expect(plain).not.toContain("Layout:")
  })

  it("hands a new screen the tested API's real response when there is one, and lets it write the fetching hook", () => {
    const spec = { id: "wx", name: "Weather", purpose: "p", keyElements: [], navigatesTo: [], presentation: "tab" as const }
    const build = (apiSamples?: string) => newScreen(spec, "wx", "app/(tabs)/wx.tsx", { manifest, data, components: {}, motion: "subtle", apiSamples })
    expect(build('<api url="https://api.open-meteo.com/v1/forecast" status="200">{ "current": {} }</api>')).toContain("https://api.open-meteo.com/v1/forecast")
    expect(build()).not.toContain("<api")
    expect(build()).toContain("hooks/use<Name>.ts")
  })

  it("gives edits and new screens the default design, or the creator's design.md instead of it", () => {
    const spec = { id: "feed", name: "Feed", purpose: "p", keyElements: [], navigatesTo: [], presentation: "tab" as const }
    const custom = "# Brand\nUse sharp corners and #FF3300."
    const prompts = (designDoc?: string) => [
      verifiedEditPrompt("x", [], { manifest, components: "", data, designDoc }),
      newScreen(spec, "feed", "app/(tabs)/feed.tsx", { manifest, data, components: {}, motion: "subtle", designDoc }),
    ]
    for (const p of prompts()) expect(p).toContain("Design system (default)")
    for (const p of prompts(custom)) {
      expect(p).toContain("#FF3300")
      expect(p).not.toContain("Design system (default)")
    }
  })

  it("starts every screen of a build with the same head, so it is read from the cache after the first screen", () => {
    const ctx = { manifest, data, hooks: HOOKS, components: { "components/Badge.tsx": "export function Badge() {}" }, motion: "subtle" as const, designDoc: "# Brand" }
    const feed = { id: "feed", name: "Feed", purpose: "p", keyElements: [], navigatesTo: [], presentation: "tab" as const }
    const [headA, tailA] = verifiedNewScreenPrompt(feed, "feed", "app/(tabs)/feed.tsx", { ...ctx, styleReference: "draft" })
    const [headB, tailB] = verifiedNewScreenPrompt({ ...feed, id: "post", name: "Post" }, "post", "app/post.tsx", ctx)
    expect(headA).toBe(headB)
    expect(headA).toContain("# Brand")
    expect(tailA).toContain('Screen to write: "Feed"')
    expect(tailB).toContain('Screen to write: "Post"')
  })

  it("tells only the screen the app opens on that it has no back button", () => {
    const stack = (title: string) => ({ title, presentation: "stack" as const })
    const screens = { books: { title: "Books", presentation: "tab" as const }, "sign-in": stack("Sign in") }
    const told = (m: Pick<AppManifest, "screens" | "navigation">, id: string) => {
      const spec = { id, name: id, purpose: "p", keyElements: [], navigatesTo: [], presentation: "stack" as const }
      return newScreen(spec, id, `app/${id}.tsx`, { manifest: { ...manifest, ...m }, data, hooks: HOOKS, components: {}, motion: "subtle" }).includes("The app opens on this screen")
    }
    const signInFirst = { screens, navigation: { tabs: ["books"], initial: "books" } }
    expect([told(signInFirst, "sign-in"), told(signInFirst, "books")]).toEqual([true, false])
    // Behind a welcome screen, sign-in is pushed and does go back.
    const welcomeFirst = { screens: { ...screens, welcome: stack("Welcome") }, navigation: { tabs: ["books"], initial: "welcome" } }
    expect([told(welcomeFirst, "welcome"), told(welcomeFirst, "sign-in")]).toEqual([true, false])
  })

  it("keeps every screen the same width and gives pushed screens a way back", () => {
    expect(VERIFIED_CODER_INSTRUCTIONS).toContain("same content width")
    expect(VERIFIED_CODER_INSTRUCTIONS).toContain("padded={false}")
    expect(VERIFIED_CODER_INSTRUCTIONS).toContain('icon="chevron-back"')
    expect(VERIFIED_CODER_INSTRUCTIONS).toContain("router.canGoBack()")
    // The craft rules must not contradict the kit's own screen margin with a different number.
    expect(VERIFIED_CODER_INSTRUCTIONS).not.toContain("20pt screen margins")
  })

  it("warns that a possibly-missing field needs a fallback before it reaches a number prop", () => {
    expect(VERIFIED_CODER_INSTRUCTIONS).toContain("give it a fallback")
  })

  it("tells the model a hook is its own file to edit, and how to change the data, so a pin-style request has a way to be built", () => {
    expect(VERIFIED_CODER_INSTRUCTIONS).toContain("you can and should edit them")
    expect(VERIFIED_CODER_INSTRUCTIONS).toContain("Don't ask the user for permission")
    expect(VERIFIED_CODER_INSTRUCTIONS).toContain("/collections/<name>/fields/<field>")
    expect(VERIFIED_CODER_INSTRUCTIONS).toContain('"unique"')
  })

  it("keeps screens off stores, the seed file, the network client and React Query in the shared tech rules", () => {
    expect(TECH_RULES).toContain('screens and components import only that hook ("@/hooks/use<Name>")')
    expect(TECH_RULES).toContain('never a store, "@/data/seed.json", "@/lib/api", axios or React Query')
  })
})

describe("conversion prompts", () => {
  const targets = (path: string) => [{ path, code: "export {}" }]

  it("teach the query route, and add the hook rules only when a hook is being converted", () => {
    const hook = conversionPrompt(restClient, targets("hooks/usePosts.ts"), data)
    expect(hook).toContain("POST   /collections/:name/query")
    expect(hook).toContain("never mutateAsync")
    expect(hook).toContain("optimistic update")
    expect(hook).toContain("useInfiniteQuery")
    expect(conversionPrompt(restClient, targets("app/home.tsx"), data)).not.toContain("never mutateAsync")
    expect(conversionPrompt(null, targets("hooks/usePosts.ts"), data)).toContain("hasMore false")
  })

  it("gives an edited hook the platform's own version to start from, so it keeps the real stores", () => {
    const platform = [{ path: "hooks/usePosts.ts", code: 'import { usePostsStore } from "@/stores/usePostsStore"' }, { path: "stores/usePostsStore.ts", code: "export const usePostsStore = 1" }]
    const p = conversionPrompt(null, targets("hooks/usePosts.ts"), data, platform)
    expect(p).toContain('<platform path="hooks/usePosts.ts">\nimport { usePostsStore } from "@/stores/usePostsStore"\n</platform>')
    expect(p).toContain('<platform path="stores/usePostsStore.ts">')
    expect(p).toContain("never create another store for a collection")
    expect(conversionPrompt(null, targets("hooks/usePosts.ts"), data)).not.toContain("<platform")
  })

  it("still forbids anything but a data-access rewrite", () => {
    expect(CONVERSION_INSTRUCTIONS).toContain("EXACT SAME JSX structure")
  })
})

describe("the account screen", () => {
  it("is told to have sign out and delete account, and no other screen is", () => {
    const ctx = { manifest, data, hooks: HOOKS, components: {}, motion: "subtle" as const, designDoc: "" }
    const menu = { id: "menu", name: "Menu", purpose: "p", keyElements: [], navigatesTo: [], presentation: "tab" as const }
    const tail = (spec: Parameters<typeof newScreen>[0]) => verifiedNewScreenPrompt(spec, "menu", "app/(tabs)/menu.tsx", ctx)[1]
    expect(tail({ ...menu, account: true })).toContain("awaits deleteAccount()")
    expect(tail(menu)).not.toContain("awaits deleteAccount()")
  })

  it("gives an edit the same rules for them", () => {
    expect(VERIFIED_CODER_INSTRUCTIONS).toContain("Never a filled red button")
  })
})
