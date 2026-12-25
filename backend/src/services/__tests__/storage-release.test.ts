import { beforeEach, describe, expect, it, vi } from "vitest";

const { send } = vi.hoisted(() => ({ send: vi.fn() }));
vi.mock("@aws-sdk/client-s3", async (original) => ({
  ...(await original<typeof import("@aws-sdk/client-s3")>()),
  S3Client: vi.fn(() => ({ send })),
}));

import { getRelease } from "../storage";

beforeEach(() => {
  send.mockReset();
});

describe("getRelease", () => {
  it.each([
    ["NoSuchKey", { name: "NoSuchKey" }],
    ["NotFound", { name: "NotFound" }],
    ["a bare 404", { name: "UnknownError", $metadata: { httpStatusCode: 404 } }],
  ])("answers null for a missing file (%s)", async (_label, err) => {
    send.mockRejectedValue(err);
    expect(await getRelease("tendril-app/x.json")).toBeNull();
  });

  it("still throws for a real failure", async () => {
    send.mockRejectedValue({ name: "AccessDenied", $metadata: { httpStatusCode: 403 } });
    await expect(getRelease("tendril-app/x.json")).rejects.toMatchObject({ name: "AccessDenied" });
  });
});
