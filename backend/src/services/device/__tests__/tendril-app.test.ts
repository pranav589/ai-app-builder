import fs from "node:fs"
import path from "node:path"
import { expect, it } from "vitest"

import { packageJson } from "@/lib/app-project/templates"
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
