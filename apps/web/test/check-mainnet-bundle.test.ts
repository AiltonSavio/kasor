import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findMarkers } from "../scripts/check-mainnet-bundle.mjs";

function bundle(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), "bundle-"));
  mkdirSync(join(dir, "chunks"));
  for (const [name, source] of Object.entries(files)) writeFileSync(join(dir, "chunks", name), source);
  return dir;
}

describe("the mainnet bundle check", () => {
  it("passes a chunk that only forgets the demo wallet's key", () => {
    const dir = bundle({
      "a.js":
        't.s(["forgetDemoWallet",0,function(){try{localStorage.removeItem("card-margin:demo-wallet")}catch{}}])',
    });
    expect(findMarkers(dir)).toEqual([]);
  });

  it("passes the words Demo wallet and the drip's path when no code reads or saves the key", () => {
    const dir = bundle({ "w.js": 'n==="Demo wallet"?1:0;fetch("/api/drip")' });
    expect(findMarkers(dir)).toEqual([]);
  });

  it("fails a chunk that reads the key, naming the marker and the chunk", () => {
    const dir = bundle({ "ok.js": "1", "demo.js": 'let r=localStorage.getItem("card-margin:demo-wallet")' });
    expect(findMarkers(dir)).toMatchObject([
      { what: "the demo wallet's key used for more than deleting it", file: join(dir, "chunks", "demo.js") },
    ]);
  });

  it("fails a chunk that keeps the key in a variable, as the minifier writes the wallet's own code", () => {
    const dir = bundle({
      "w.js": 'let n="card-margin:demo-wallet",o="Demo wallet";function i(){return localStorage.getItem(n)}',
    });
    expect(findMarkers(dir)).toHaveLength(1);
  });

  it("fails a chunk that saves the key", () => {
    const dir = bundle({ "w.js": 'localStorage.setItem("card-margin:demo-wallet",JSON.stringify(a))' });
    expect(findMarkers(dir).map((f: { what: string }) => f.what)).toEqual([
      "the demo wallet's key used for more than deleting it",
    ]);
  });
});
