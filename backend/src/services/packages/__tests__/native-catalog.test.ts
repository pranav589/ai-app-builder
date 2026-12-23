import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"

import { EXPO_GO_PACKAGES } from "@app/shared/app-project/native-catalog"
import { runtimeOf, tendrilAppNeeded } from "@app/shared/app-project/prune"
import { releasedPackages } from "@/lib/native-releases/catalog"
import { tendrilAppConfig } from "@/lib/device/tendril-app"
import { guardedLoader, NATIVE_STUB } from "../native-stub"

describe("the Expo Go catalog", () => {
  it("holds the versions Expo pins for this SDK", () => {
    const pins = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../../vendor/type-bundle/node_modules/expo/bundledNativeModules.json"), "utf8")) as Record<string, string>
    for (const [name, version] of Object.entries(EXPO_GO_PACKAGES)) expect(pins[name], name).toBe(version)
  })

  it("holds no package the apps already have built in", () => {
    for (const name of ["react-native-reanimated", "expo-camera", "react-native-maps", "expo-router"]) expect(name in EXPO_GO_PACKAGES).toBe(false)
  })
})

describe("runtimeOf", () => {
  it("is js with no native code", () => {
    expect(runtimeOf("date-fns", [])).toBe("js")
  })
  it("is expo-go for a catalog package whose native code is all covered", () => {
    expect(runtimeOf("react-native-svg", ["react-native-svg"])).toBe("expo-go")
    expect(runtimeOf("@shopify/react-native-skia", ["@shopify/react-native-skia", "react-native-reanimated"])).toBe("expo-go")
  })
  it("is store for anything else", () => {
    expect(runtimeOf("toastify-react-native", ["react-native-vector-icons"])).toBe("store")
    expect(runtimeOf("react-native-svg", ["react-native-svg", "react-native-vector-icons"])).toBe("store")
    // Native code of its own that no preview app has, even though what else it needs is covered.
    expect(runtimeOf("some-native-lib", ["some-native-lib", "react-native-svg"])).toBe("store")
  })
  it("is js for a package with no native code of its own that is built on covered ones (its bundle leaves them out)", () => {
    expect(runtimeOf("react-native-qrcode-svg", ["react-native-svg"])).toBe("js")
  })
})

/** Runs generated module code the way Metro would, with `require` answering for the modules given. */
function run(code: string, modules: Record<string, unknown>) {
  const module = { exports: {} as unknown }
  const warn = console.warn
  console.warn = () => {}
  try {
    new Function("require", "module", code)((name: string) => {
      if (!(name in modules)) throw new Error(`Cannot find native module ${name}`)
      return modules[name]
    }, module)
  } finally {
    console.warn = warn
  }
  return module.exports as Record<string, unknown>
}

describe("guardedLoader", () => {
  it("exports the real module when it is there", () => {
    const real = { Svg: "real" }
    expect(run(guardedLoader("react-native-svg"), { "react-native-svg": real })).toBe(real)
  })

  it("falls back to the stand-in when the module can't load", () => {
    const stub = run(guardedLoader("react-native-svg"), { react: {} }) as { Svg: unknown; then: unknown }
    expect(typeof stub.Svg).toBe("function")
    expect(stub.then).toBeUndefined()
  })

  it("is the stand-in itself for a package no preview app has", () => {
    expect(typeof run(NATIVE_STUB, { react: {} }).anything).toBe("function")
  })
})

describe("the stand-in inside real React", () => {
  const stubOf = () => run(NATIVE_STUB, {}) as Record<string, unknown>

  /** Renders with the real react-dom and returns what React reported. */
  function render(build: (React: typeof import("react"), stub: Record<string, unknown>) => import("react").ReactElement) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const React = require("react") as typeof import("react")
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { renderToStaticMarkup } = require("react-dom/server") as typeof import("react-dom/server")
    const errors: unknown[][] = []
    const error = console.error
    console.error = (...args: unknown[]) => void errors.push(args)
    try {
      const html = renderToStaticMarkup(build(React, stubOf()))
      return { html, errors }
    } finally {
      console.error = error
    }
  }

  it("renders as a component with no children without a React warning", () => {
    const { html, errors } = render((React, stub) => React.createElement("div", null, React.createElement(stub.Toastify as never)))
    expect(html).toBe("<div></div>")
    expect(errors).toEqual([])
  })

  it("shows real children and drops a stand-in used as a child", () => {
    const { html, errors } = render((React, stub) => React.createElement(stub.Container as never, null, React.createElement("b", null, "hi"), stub.Other as never))
    expect(html).toBe("<b>hi</b>")
    expect(errors).toEqual([])
  })

  it("still returns a stand-in when called like a function", () => {
    const stub = stubOf() as { Toast: { show: (t: string, o: object) => { then: unknown; id: unknown } } }
    const result = stub.Toast.show("Nice work!", { duration: 1 })
    expect(result.then).toBeUndefined()
    expect(typeof result.id).toBe("function")
  })
})

describe("the community libraries", () => {
  it("run in the Tendril app, together with the Nitro modules they are built on", () => {
    const released = releasedPackages()
    expect(runtimeOf("react-native-mmkv", ["react-native-mmkv", "react-native-nitro-modules"], released)).toBe("tendril")
    expect(runtimeOf("react-native-mmkv", ["react-native-mmkv", "react-native-nitro-modules"])).toBe("store")
  })

  it("make a project ask for the app that has them", () => {
    const files = { "app/index.tsx": `import { MMKV } from "react-native-mmkv"\nexport default () => null` }
    expect(tendrilAppNeeded(files, { "react-native-mmkv": "4.3.2" }, releasedPackages())).toBe(5)
  })

  it("are in the app, with the Bluetooth plugin", () => {
    const config = tendrilAppConfig()
    expect(JSON.parse(config["package.json"]).dependencies["react-native-vision-camera"]).toBe("5.2.5")
    expect(JSON.parse(config["app.json"]).expo.plugins).toContain("react-native-ble-plx")
  })
})
