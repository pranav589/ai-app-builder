import { describe, expect, it } from "vitest"
import { expoChildEnv } from "../child-env"

describe("expoChildEnv", () => {
  const source = {
    PATH: "/usr/bin",
    HOME: "/home/app",
    NODE_ENV: "production",
    CI: "1",
    EXPO_OFFLINE: "1",
    EXPO_TOKEN: "expo-secret",
    DATABASE_URL: "postgres://secret",
    SECRETS_ENCRYPTION_KEY: "k",
    AI_API_KEY: "sk-secret",
    S3_SECRET_ACCESS_KEY: "s3-secret",
    PUBLISH_WEBHOOK_SECRET: "w",
  }

  it("passes what a build needs and none of the server's secrets", () => {
    const env = expoChildEnv(source)
    expect(env).toMatchObject({ PATH: "/usr/bin", HOME: "/home/app", NODE_ENV: "production", EXPO_OFFLINE: "1" })
    for (const secret of ["DATABASE_URL", "SECRETS_ENCRYPTION_KEY", "AI_API_KEY", "S3_SECRET_ACCESS_KEY", "PUBLISH_WEBHOOK_SECRET", "EXPO_TOKEN"]) {
      expect(env, secret).not.toHaveProperty(secret)
    }
  })

  it("drops CI, which would change how Expo and Metro behave", () => {
    expect(expoChildEnv(source)).not.toHaveProperty("CI")
  })

  it("lets the caller add settings", () => {
    expect(expoChildEnv(source, { EXPO_OFFLINE: "0", FOO: "bar" })).toMatchObject({ EXPO_OFFLINE: "0", FOO: "bar" })
  })
})
