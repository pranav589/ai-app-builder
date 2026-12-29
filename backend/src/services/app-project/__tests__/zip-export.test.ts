import JSZip from "jszip"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AppDoc } from "@app/shared/app-runtime/app-doc"
import { supabaseProvider } from "@/lib/app-backend/supabase"
import { buildExportFileMap, excludeFromTsconfig, zipFileMap } from "../zip-export"
import { PLATFORM_KIT_FILES } from "../platform-kits"
import { withBackend } from "../with-backend"

vi.mock("../with-backend", () => ({ withBackend: vi.fn() }))
vi.mock("../../store/store-settings.service", () => ({ storeExportFiles: vi.fn(async (_id: string, appJson: string) => ({ appJson, binaries: {} })) }))

/** A doc whose workspace is exactly `files` (no screens, so each file is a plain project file). */
const docOf = (files: Record<string, string>, extra: Partial<AppDoc> = {}): AppDoc => ({ v: 2, screens: [], files, backend: { provider: "local" }, ...extra })

const notConnected = (files: Record<string, string>) => ({ files, provider: null })
const connected = (files: Record<string, string>) => ({
  files: { ...files, "lib/backend/index.ts": "remote backend", "tsconfig.json": '{"extends":"expo/tsconfig.base"}' },
  provider: supabaseProvider,
})

beforeEach(() => {
  vi.mocked(withBackend).mockReset()
})

describe("zip-export", () => {
  it("buildExportFileMap merges workspace files, scaffold files, and README.md", async () => {
    const inputFiles = {
      "app/index.tsx": "export default function Screen() {}",
      "package.json": '{"name": "test"}',
    }
    vi.mocked(withBackend).mockImplementation(async (_id, files) => notConnected(files))
    const { files: result } = await buildExportFileMap("p1", "My Cool App", docOf(inputFiles))

    expect(result["app/index.tsx"]).toBe(inputFiles["app/index.tsx"])
    expect(result["package.json"]).toBe(inputFiles["package.json"])
    expect(result["babel.config.js"]).toBeDefined()
    expect(result["metro.config.js"]).toBeDefined()
    expect(result[".gitignore"]).toBeDefined()
    expect(result["README.md"]).toContain("# My Cool App")
    expect(result["README.md"]).not.toContain("Supabase")
    expect(Object.keys(result).some((p) => p.startsWith("server/"))).toBe(false)
  })

  it("ships the current platform files, not the copies stored at the app's last edit", async () => {
    vi.mocked(withBackend).mockImplementation(async (_id, files) => notConnected(files))
    const { files: result } = await buildExportFileMap("p1", "My Cool App", docOf({ "app/index.tsx": "x", "kit/index.tsx": "old" }))
    expect(result["kit/index.tsx"]).toBe(PLATFORM_KIT_FILES["kit/index.tsx"])
  })

  it("a connected app's ZIP/GitHub export also gets the self-host server, env templates and README steps", async () => {
    vi.mocked(withBackend).mockImplementation(async (_id, files) => connected(files))
    const { files: result } = await buildExportFileMap("p1", "My Cool App", docOf({ "app/index.tsx": "x" }), { selfHost: true })

    expect(result["lib/backend/index.ts"]).toBe("remote backend")
    expect(result["server/index.ts"]).toContain("createServer")
    expect(result["server/.env.example"]).toContain("DATABASE_URL")
    expect(result[".env.example"]).toContain("EXPO_PUBLIC_API_URL")
    expect(result[".gitignore"]).toContain(".env")
    expect(result["README.md"]).toContain("Option B: run your own server")
    expect(JSON.parse(result["tsconfig.json"]).exclude).toContain("server")
  })

  it("a connected app's APK/web build gets the backend but not the server or its README", async () => {
    vi.mocked(withBackend).mockImplementation(async (_id, files) => connected(files))
    const { files: result } = await buildExportFileMap("p1", "My Cool App", docOf({ "app/index.tsx": "x" }))

    expect(result["lib/backend/index.ts"]).toBe("remote backend")
    expect(Object.keys(result).some((p) => p.startsWith("server/"))).toBe(false)
    expect(result[".env.example"]).toBeUndefined()
    expect(result["README.md"]).not.toContain("Option B")
  })

  it("an app that isn't connected gets no server even for a ZIP/GitHub export", async () => {
    vi.mocked(withBackend).mockImplementation(async (_id, files) => notConnected(files))
    const { files: result } = await buildExportFileMap("p1", "My Cool App", docOf({ "app/index.tsx": "x" }), { selfHost: true })
    expect(Object.keys(result).some((p) => p.startsWith("server/"))).toBe(false)
  })

  it("refuses a project that was never built, with a message the UI can show", async () => {
    await expect(buildExportFileMap("p1", "My Cool App", docOf({}))).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/Build the app/) })
    expect(withBackend).not.toHaveBeenCalled()
  })

  it("zipFileMap creates a valid ZIP buffer that can be loaded back", async () => {
    const files = {
      "app/index.tsx": "export default function Screen() {}",
      "README.md": "# Readme Content",
    }
    const buffer = await zipFileMap(files)
    expect(Buffer.isBuffer(buffer)).toBe(true)

    const unzipped = await JSZip.loadAsync(buffer)
    const indexFile = unzipped.file("app/index.tsx")
    const readmeFile = unzipped.file("README.md")

    expect(indexFile).not.toBeNull()
    expect(readmeFile).not.toBeNull()
    expect(await indexFile!.async("string")).toBe("export default function Screen() {}")
    expect(await readmeFile!.async("string")).toBe("# Readme Content")
  })

  it("zipFileMap keeps binary files byte for byte", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff])
    const unzipped = await JSZip.loadAsync(await zipFileMap({ "README.md": "x" }, { "assets/store/icon.png": png }))
    expect(Buffer.from(await unzipped.file("assets/store/icon.png")!.async("uint8array"))).toEqual(png)
  })
})

describe("excludeFromTsconfig", () => {
  it("keeps the app's settings and excludes the backend's own folders", () => {
    const out = JSON.parse(excludeFromTsconfig('{"extends":"expo/tsconfig.base","include":["**/*.ts"]}', ["supabase/schema.sql", "supabase/functions/app-api/index.ts", "server/index.ts", "BACKEND.md"])!)
    expect(out.extends).toBe("expo/tsconfig.base")
    expect(out.exclude).toEqual(["server", "supabase", "node_modules"])
  })

  it("passes through a missing or unreadable tsconfig", () => {
    expect(excludeFromTsconfig(undefined, [])).toBeUndefined()
    expect(excludeFromTsconfig("not json", [])).toBe("not json")
  })
})
