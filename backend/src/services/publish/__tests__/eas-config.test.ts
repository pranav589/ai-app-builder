import { describe, expect, it } from "vitest"
import {
  buildConfigureUpdatesScript,
  buildEasJson,
  buildReportScript,
  buildWorkflowYaml,
  patchAppJsonForPublish,
  profileName,
  saveReportJs,
} from "../eas-config"

describe("eas-config", () => {
  describe("profileName", () => {
    it("maps android aab to production-aab", () => {
      expect(profileName("android", "aab")).toBe("production-aab")
    })

    it("maps android apk to production-apk", () => {
      expect(profileName("android", "apk")).toBe("production-apk")
    })

    it("maps ios ipa to production-ipa", () => {
      expect(profileName("ios", "ipa")).toBe("production-ipa")
    })

    it("throws on invalid platform/format combinations", () => {
      expect(() => profileName("android", "ipa" as any)).toThrow()
      expect(() => profileName("ios", "apk" as any)).toThrow()
      expect(() => profileName("ios", "aab" as any)).toThrow()
    })
  })

  describe("buildEasJson", () => {
    it("generates valid eas.json with all three profiles and appVersionSource remote", () => {
      const jsonStr = buildEasJson()
      const parsed = JSON.parse(jsonStr)

      expect(parsed.cli.appVersionSource).toBe("remote")
      expect(parsed.build["production-aab"].android.buildType).toBe("app-bundle")
      expect(parsed.build["production-apk"].android.buildType).toBe("apk")
      expect(parsed.build["production-ipa"].ios.buildConfiguration).toBe("Release")
    })
  })

  describe("patchAppJsonForPublish", () => {
    it("overwrites version, android.package, ios.bundleIdentifier, leaving AI fields intact", () => {
      const originalAppJson = JSON.stringify({
        expo: {
          name: "My App",
          slug: "my-app",
          customField: "keep-me",
          android: {
            package: "old.package",
            adaptiveIcon: { backgroundColor: "#fff" },
          },
          ios: {
            bundleIdentifier: "old.bundle",
            supportsTablet: true,
          },
        },
      })

      const identity = {
        androidPackage: "com.anything.myapp",
        iosBundleId: "com.anything.myapp",
        easProjectId: "eas-proj-123",
        expoOwner: "my-org",
      }

      const patched = patchAppJsonForPublish(originalAppJson, identity, "2.1.0")
      const result = JSON.parse(patched)

      expect(result.expo.name).toBe("My App")
      expect(result.expo.customField).toBe("keep-me")
      expect(result.expo.version).toBe("2.1.0")
      expect(result.expo.owner).toBe("my-org")
      expect(result.expo.android.package).toBe("com.anything.myapp")
      expect(result.expo.android.adaptiveIcon.backgroundColor).toBe("#fff")
      expect(result.expo.ios.bundleIdentifier).toBe("com.anything.myapp")
      expect(result.expo.ios.supportsTablet).toBe(true)
      expect(result.expo.extra.eas.projectId).toBe("eas-proj-123")
    })

    it("handles empty or malformed app.json gracefully", () => {
      const identity = {
        androidPackage: "com.anything.myapp",
        iosBundleId: "com.anything.myapp",
      }

      const patched = patchAppJsonForPublish("", identity, "1.0.0")
      const result = JSON.parse(patched)

      expect(result.expo.version).toBe("1.0.0")
      expect(result.expo.android.package).toBe("com.anything.myapp")
      expect(result.expo.ios.bundleIdentifier).toBe("com.anything.myapp")
    })
  })

  describe("buildWorkflowYaml", () => {
    it("includes workflow_dispatch, eas-version, and continue-on-error", () => {
      const yaml = buildWorkflowYaml()
      expect(yaml).toContain("workflow_dispatch:")
      expect(yaml).toContain("build_id:")
      expect(yaml).toContain("expo/expo-github-action@v8")
      expect(yaml).toContain("secrets.EXPO_TOKEN")
      expect(yaml).toContain("continue-on-error: true")
      expect(yaml).toContain("if: always()")
      expect(yaml).toContain(".github/scripts/report-build.js")
    })
  })

  describe("over-the-air updates", () => {
    const identity = { androidPackage: "com.a.notes", iosBundleId: "com.a.notes" }

    it("puts every build profile on the production update channel", () => {
      const eas = JSON.parse(buildEasJson())
      for (const profile of ["production-aab", "production-apk", "production-ipa"]) expect(eas.build[profile].channel).toBe("production")
    })

    it("sets the fingerprint runtime version, and the update URL once the EAS project is known", () => {
      const first = JSON.parse(patchAppJsonForPublish('{"expo":{"name":"Notes"}}', identity, "1.0.0")).expo
      expect(first.runtimeVersion).toEqual({ policy: "fingerprint" })
      expect(first.updates).toBeUndefined()
      const later = JSON.parse(patchAppJsonForPublish('{"expo":{"name":"Notes"}}', { ...identity, easProjectId: "p-123" }, "1.0.1")).expo
      expect(later.updates).toEqual({ url: "https://u.expo.dev/p-123" })
    })

    it("adds expo-updates and configures updates after eas init, before the build", () => {
      const yaml = buildWorkflowYaml()
      const order = ["npx expo install expo-updates expo-linking", "eas init", "configure-updates.js", "eas build --platform"].map((s) => yaml.indexOf(s))
      expect(order.every((i) => i > 0)).toBe(true)
      expect([...order].sort((a, b) => a - b)).toEqual(order)
      expect(yaml).toContain("git add package.json package-lock.json")
    })

    it("ships a configure script that is valid JavaScript", () => {
      expect(() => new Function("require", buildConfigureUpdatesScript())).not.toThrow()
    })
  })

  describe("buildReportScript", () => {
    it("bakes in the webhook URL", () => {
      const script = buildReportScript({ webhookUrl: "https://example.com/api/publish/webhook" })
      expect(script).toContain("https://example.com/api/publish/webhook")
      expect(script).toContain("x-publish-signature")
      expect(script).toContain("PUBLISH_WEBHOOK_SECRET")
    })
  })

  describe("saveReportJs", () => {
    it("logs a failed save and carries on to the post", () => {
      const fs = { writeFileSync: () => { throw new Error("disk full") } }
      const console = { error: () => {} }
      const run = new Function("fs", "console", "body", `${saveReportJs("body")}; return "posted"`)
      expect(run(fs, console, "{}")).toBe("posted")
    })
  })
})
