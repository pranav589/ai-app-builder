import ts from "typescript"
import { describe, expect, it } from "vitest"
import { BACKEND_CALLS_MODULE, NO_BACKEND_FEATURES, type BackendFeatures } from "@app/shared/app-backend/providers"
import { serverSchema } from "@app/shared/manifest/server"
import { sampleType, serverClientSource } from "@app/shared/manifest/server-client"

const server = serverSchema.parse({
  secrets: { TMDB_KEY: { label: "TMDB key" } },
  apis: {
    movieDb: {
      label: "TMDB",
      baseUrl: "https://api.themoviedb.org/3",
      key: "TMDB_KEY",
      auth: { in: "header", name: "Authorization", prefix: "Bearer " },
      endpoints: {
        search: { path: "/search/movie", params: ["query", "page"], sample: { results: [{ id: 1, title: "Up", poster_path: null }, { id: 2, title: "Cars", poster_path: "/c.jpg", adult: false }] } },
        movie: { path: "/movie/{id}", sample: { id: 1, title: "Up", genres: [{ id: 16, name: "Animation" }] } },
        trending: { path: "/trending/movie/day", sample: { results: [] } },
      },
    },
  },
})

// Just enough of react and the app's backend-calls module for the generated file to type-check on its own.
const STUBS = `
declare const __DEV__: boolean
declare module "react" {
  export function useState<T>(init: T): [T, (next: T | ((prev: T) => T)) => void]
  export function useEffect(run: () => void | (() => void), deps: unknown[]): void
  export function useCallback<T>(fn: T, deps: unknown[]): T
}
declare module "${BACKEND_CALLS_MODULE}" {
  export function callFunction(name: string, body: unknown): Promise<{ data?: unknown; error?: { code?: string; message: string } }>
}
`

/** Type errors in the generated lib/server.ts plus a screen that uses it. */
function typeErrors(source: string, usage: string): string[] {
  const files: Record<string, string> = { "/app/stubs.d.ts": STUBS, "/app/lib/server.ts": source, "/app/screen.ts": usage }
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ["lib.es2022.d.ts", "lib.dom.d.ts"], types: [] }
  const host = ts.createCompilerHost(options)
  const getSourceFile = host.getSourceFile
  host.getSourceFile = (name, version) => (files[name] !== undefined ? ts.createSourceFile(name, files[name], version) : getSourceFile(name, version))
  host.fileExists = (name) => files[name] !== undefined || ts.sys.fileExists(name)
  host.readFile = (name) => files[name] ?? ts.sys.readFile(name)
  host.directoryExists = (dir) => dir.startsWith("/app") || ts.sys.directoryExists(dir)
  const program = ts.createProgram(Object.keys(files), options, host)
  return ts.getPreEmitDiagnostics(program).map((d) => `${d.file?.fileName ?? ""}: ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`)
}

const USAGE = `
import { callApi, useApi, type MovieDbSearch } from "./lib/server"
export async function run() {
  const found = await callApi("movieDb", "search", { query: "up" })
  const first: string = found.results[0].title
  const poster: string | null | undefined = found.results[0].poster_path
  const adult: boolean | undefined = found.results[0].adult
  const movie = await callApi("movieDb", "movie", { id: 7 })
  const genre: string = movie.genres[0].name
  await callApi("movieDb", "trending")
  const list: MovieDbSearch["results"] = found.results
  return [first, poster, adult, genre, list]
}
export function useScreen() {
  const { data, isLoading, error, refetch } = useApi("movieDb", "search", { query: "up", page: 2 })
  return [data?.results.length, isLoading, error?.message, refetch]
}
`

const RUNS_APIS: BackendFeatures = { push: false, serverApis: true }

describe("lib/server.ts", () => {
  it("types a sample: array objects merged, missing keys optional, null kept", () => {
    expect(sampleType([{ a: 1 }, { a: 2, b: "x" }])).toBe("{\n  a: number\n  b?: string\n}[]")
    expect(sampleType({ v: null, w: [1, "a"] })).toBe("{\n  v: null\n  w: (number | string)[]\n}")
    expect(sampleType([])).toBe("unknown[]")
  })

  it.each([
    ["with a backend that runs the API function", RUNS_APIS],
    ["with a backend that doesn't", NO_BACKEND_FEATURES],
    ["without one", undefined],
  ])("type-checks %s, with typed params and responses", (_name, features) => {
    const source = serverClientSource(server, features)
    expect(typeErrors(source, USAGE)).toEqual([])
    expect(source.includes(BACKEND_CALLS_MODULE)).toBe(!!features?.serverApis)
  }, 30_000)

  it("refuses an unknown endpoint, a missing path param and a param it doesn't list", () => {
    const source = serverClientSource(server, RUNS_APIS)
    const bad = (call: string) => typeErrors(source, `import { callApi } from "./lib/server"\nexport const x = ${call}`).length
    expect(bad(`callApi("movieDb", "nope")`)).toBeGreaterThan(0)
    expect(bad(`callApi("movieDb", "movie")`)).toBeGreaterThan(0)
    expect(bad(`callApi("movieDb", "search", { language: "en" })`)).toBeGreaterThan(0)
  }, 30_000)
})
