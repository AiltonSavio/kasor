import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SkeletonFromLastVisit } from "../src/components/YoursSizes";

describe("the Your Cards skeleton on the server", () => {
  it("renders the default skeleton without a browser", () => {
    const html = renderToString(<SkeletonFromLastVisit wallet={undefined} />);
    expect(html).toContain("sk-yours");
  });
});
