// QA 2026-11-27, defect 6: the Your Cards skeleton read `document` while rendering, and the server render of /cards (where a
// remembered wallet is still being restored) failed with "document is not defined".
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SkeletonFromLastVisit } from "../src/components/YoursSizes";

describe("the Your Cards skeleton on the server", () => {
  it("renders the default skeleton without a browser", () => {
    const html = renderToString(<SkeletonFromLastVisit wallet={undefined} />);
    expect(html).toContain("sk-yours");
  });
});
