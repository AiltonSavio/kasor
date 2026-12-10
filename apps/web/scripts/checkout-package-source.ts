// Writes the pack checkout package's source into the site, which serves it at /developers/checkout/package/<file> while
// the package is not on npm. Rerun after changing packages/checkout/src; test/developer-page.test.ts fails until then.
//   pnpm exec tsx scripts/checkout-package-source.ts
import { writeFileSync } from "node:fs";
import { packageSourceModule } from "./checkoutPackageSource";

writeFileSync("src/lib/developers/packageSource.ts", packageSourceModule());
console.log("wrote src/lib/developers/packageSource.ts");
