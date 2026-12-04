import { describe, expect, it } from "vitest"
import type { AppDoc } from "@app/shared/app-runtime/app-doc"
import type { AppManifest } from "@app/shared/manifest/schema"
import { readTendrilMeta, TendrilMetaError, tendrilMetaFile } from "../tendril-meta"
import { PLATFORM_KIT_FILES } from "../platform-kits"

const manifest: AppManifest = {
  schemaVersion: 1,
  app: { name: "Habit Tracker", slug: "habit-tracker" },
  screens: {
    home: { title: "Home", presentation: "tab", icon: "home-outline" },
    profile: { title: "Profile", presentation: "tab", icon: "person-outline" },
  },
  navigation: { tabs: ["home", "profile"], initial: "home" },
  collections: {},
  allowedPackages: ["react", "react-native"],
}
const themes = { themes: [], activeId: "light", hash: "h" }
const doc = (extra: Partial<AppDoc> = {}): AppDoc => ({ v: 2, screens: [], backend: { provider: "local" }, manifest, themes, ...extra })

const files = {
  "app/home.tsx": "screen",
  "components/Card.tsx": "card",
  "lib/util.ts": "util",
  "app/_layout.tsx": "layout",
  "app/index.tsx": "index",
  "package.json": '{"name":"a"}',
  "theme/themes.json": "{}",
  ...Object.fromEntries(Object.entries(PLATFORM_KIT_FILES).map(([p, c]) => [p, c])),
}

const metaOf = (d = doc()) => readTendrilMeta(tendrilMetaFile(d, files, "Habit Tracker")!)

describe("tendrilMetaFile", () => {
  it("carries what Tendril owns, not app source and not the shared kits", () => {
    const meta = metaOf()
    expect(Object.keys(meta.files).sort()).toEqual(["app/_layout.tsx", "app/index.tsx", "package.json", "theme/themes.json"])
    expect(meta).toMatchObject({ v: 1, name: "Habit Tracker", backend: "local", manifest, themes })
  })

  it("keeps a kit file the project changed, since that copy isn't the shared one", () => {
    const edited = { ...files, "kit/index.tsx": "// edited kit" }
    const meta = readTendrilMeta(tendrilMetaFile(doc(), edited, "A")!)
    expect(meta.files["kit/index.tsx"]).toBe("// edited kit")
  })

  it("is the same text for the same project, so an unchanged push changes nothing", () => {
    expect(tendrilMetaFile(doc(), files, "A")).toBe(tendrilMetaFile(doc(), files, "A"))
  })

  it("records a connected backend, and is skipped for an app without a manifest", () => {
    expect(metaOf(doc({ backend: { provider: "supabase", projectRef: "r" } })).backend).toBe("supabase")
    expect(tendrilMetaFile(doc({ manifest: undefined }), files, "A")).toBeNull()
  })
})

describe("readTendrilMeta", () => {
  const valid = () => JSON.parse(tendrilMetaFile(doc(), files, "A")!)
  const read = (value: unknown) => readTendrilMeta(typeof value === "string" ? value : JSON.stringify(value))

  it("refuses text that isn't a project file", () => {
    expect(() => read("{")).toThrow(TendrilMetaError)
    expect(() => read({ v: 2 })).toThrow(/different version/)
    expect(() => read("x".repeat(4_000_001))).toThrow(/too large/)
  })

  it("refuses an invalid manifest, name, files, theme or data model", () => {
    expect(() => read({ ...valid(), manifest: { nope: 1 } })).toThrow(/manifest/)
    expect(() => read({ ...valid(), name: " " })).toThrow(/name/)
    expect(() => read({ ...valid(), files: [] })).toThrow(/no files/)
    expect(() => read({ ...valid(), themes: { themes: "x" } })).toThrow(/theme/)
    expect(() => read({ ...valid(), data: { collections: "x" } })).toThrow(/data model/)
  })

  it("refuses unsafe paths and non-text files", () => {
    for (const path of ["../outside.ts", "/etc/passwd", "a/../../b.ts", "a\\b.ts"]) {
      expect(() => read({ ...valid(), files: { [path]: "x" } }), path).toThrow(/unusable path/)
    }
    expect(() => read({ ...valid(), files: { "a.json": 5 } })).toThrow(/unusable path/)
    // Expo Router names its special files with characters like + and brackets.
    expect(() => read({ ...valid(), files: { "app/+html.tsx": "x", ".tendril/notes.json": "{}" } })).not.toThrow()
  })

  it("drops app source from the file list, since the repo's own files are the source for it", () => {
    expect(read({ ...valid(), files: { "app/home.tsx": "evil", "package.json": "{}" } }).files).toEqual({ "package.json": "{}" })
  })
})
