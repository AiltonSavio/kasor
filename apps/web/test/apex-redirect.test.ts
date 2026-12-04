import { describe, expect, it } from "vitest";
import apex, { SANDBOX } from "../worker/apex";

const visit = (url: string, init?: RequestInit) => apex.fetch(new Request(url, init));

describe("kasor.app before mainnet", () => {
  it("sends the bare domain and www to the devnet sandbox by a 302, path and query kept", async () => {
    for (const host of ["kasor.app", "www.kasor.app"]) {
      const response = await visit(`https://${host}/packs/op-25?ref=ana#top`);
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe(`${SANDBOX}/packs/op-25?ref=ana`);
    }
  });

  it("tells no browser or cache to keep the answer, so mainnet can take the domain back", async () => {
    const response = await visit("https://kasor.app/");
    expect(response.headers.get("location")).toBe(`${SANDBOX}/`);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("answers every method the same way", async () => {
    const response = await visit("https://kasor.app/api/packs", { method: "POST", body: "{}" });
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(`${SANDBOX}/api/packs`);
  });
});
