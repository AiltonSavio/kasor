import { expect, it } from "vitest";
import Predictions from "@/app/predictions/[[...path]]/page";

it.each(["/predictions", "/predictions/positions", "/predictions/anything", "/predictions/a/b"])(
  "redirects %s to Discovery",
  async (url) => {
    const open = async () => Predictions({ params: Promise.resolve({ path: url.split("/").slice(2) }) });
    await expect(open()).rejects.toMatchObject({ digest: expect.stringMatching(/^NEXT_REDIRECT;[^;]+;\/;/) });
  },
);
