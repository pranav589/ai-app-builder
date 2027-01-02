import fs from "node:fs"
import path from "node:path"
import { expect, it, vi } from "vitest"

import { packageJson } from "@/lib/app-project/templates"
import { EXPO_GO_PACKAGES } from "@app/shared/app-project/native-catalog"
import { tendrilAppSource } from "../live-entry"
import { shellFiles } from "../tendril-shell"
import { openPageHtml } from "../open-page"
import { openInTendrilLink, TENDRIL_APP, tendrilAppConfig } from "../tendril-app"

const config = tendrilAppConfig()

it("the Tendril app is built with the versions projects are bundled with", () => {
  expect(JSON.parse(config["package.json"]).dependencies).toMatchObject(JSON.parse(packageJson("x")).dependencies)
})

it("the Tendril app is built with the plugin of every optional package", () => {
  const plugins = JSON.parse(config["app.json"]).expo.plugins
  expect(plugins).toEqual(expect.arrayContaining(["expo-notifications", "expo-audio", "expo-location"]))
})

it("the Tendril app carries the native catalog, with the plugins of the ones that need one", () => {
  const deps = JSON.parse(config["package.json"]).dependencies
  expect(deps["@shopify/react-native-skia"]).toBeUndefined()
  expect(deps).toMatchObject({ "@stripe/stripe-react-native": EXPO_GO_PACKAGES["@stripe/stripe-react-native"], "expo-contacts": EXPO_GO_PACKAGES["expo-contacts"] })
  expect(JSON.parse(config["app.json"]).expo.plugins).toEqual(expect.arrayContaining(["expo-contacts", "expo-calendar"]))
})

it("carries the Google Maps key when the build has one, where the maps plugin looks for it", () => {
  vi.stubEnv("GOOGLE_MAPS_ANDROID_API_KEY", " test-key ")
  expect(JSON.parse(tendrilAppConfig()["app.json"]).expo.plugins).toContainEqual(["react-native-maps", { androidGoogleMapsApiKey: "test-key" }])
  vi.stubEnv("GOOGLE_MAPS_ANDROID_API_KEY", "")
  expect(tendrilAppConfig()["app.json"]).not.toContain("react-native-maps")
  vi.unstubAllEnvs()
})

it("opens the home screen on every start, from an address the build decides", () => {
  const expo = JSON.parse(config["app.json"]).expo
  expect(expo.extra.tendrilShellUrl).toMatch(/\/api\/device\/tendril-shell\/manifest$/)
  expect(expo.plugins).toContainEqual(["expo-dev-client", expect.objectContaining({ launchMode: "launcher" })])
})

it("the home screen is an Expo project of its own sources, which never goes back from itself", () => {
  const files = shellFiles()
  expect(Object.keys(files)).toEqual(expect.arrayContaining(["app/index.tsx", "app/scan.tsx", "app/settings.tsx", "lib/host.ts", "package.json", "app.json"]))
  expect(tendrilAppSource).toContain("tendril-shell")
})

it("pins the launcher to the version its patch is made for", () => {
  const version = JSON.parse(config["package.json"]).overrides["expo-dev-launcher"]
  expect(fs.readdirSync(path.join(process.cwd(), "tendril-app/patches"))).toEqual([`expo-dev-launcher+${version}.patch`])
})

it("the open link names the project, our app and where to go without it", () => {
  const link = openInTendrilLink("https://api.test/api/device/p1/manifest", "https://api.test/api/device/p1/open?missing=1")
  expect(link).toBe(
    `intent://?__expo_url=https%3A%2F%2Fapi.test%2Fapi%2Fdevice%2Fp1%2Fmanifest#Intent;scheme=${TENDRIL_APP.scheme};package=${TENDRIL_APP.package};S.browser_fallback_url=https%3A%2F%2Fapi.test%2Fapi%2Fdevice%2Fp1%2Fopen%3Fmissing%3D1;end`
  )
})

it("the open page can't be made to run an app's name as code, and sends an iPhone to an Android phone", () => {
  const page = { name: "<script>alert(1)</script>", openUrl: "intent://x", downloadUrl: "https://api.test/app", missing: false, iphone: false }
  expect(openPageHtml(page)).not.toContain("<script>")
  expect(openPageHtml(page)).toContain('href="https://api.test/app"')
  expect(openPageHtml({ ...page, iphone: true })).not.toContain("intent://")
})
