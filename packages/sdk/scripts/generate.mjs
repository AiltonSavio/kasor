// Regenerates src/generated from idl/card_margin.json. Copy the IDL from target/idl after `scripts/build.sh`.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { rootNodeFromAnchor } from "@codama/nodes-from-anchor";
import { renderVisitor } from "@codama/renderers-js";
import { createFromRoot } from "codama";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const idl = JSON.parse(readFileSync(here("../idl/card_margin.json"), "utf8"));
createFromRoot(rootNodeFromAnchor(idl)).accept(
  renderVisitor(here(".."), {
    generatedFolder: "src/generated",
    syncPackageJson: false,
    deleteFolderBeforeRendering: true,
    formatCode: false,
  }),
);
