// Prints, for each candidate machine on the configured network, whether every card on its first page is Core, and
// the packs the app would offer under that rule. Read-only: getNfts and RPC reads, and generatePack probes on devnet.
//
//   pnpm exec tsx scripts/pack-core-report.ts
import { CC_API, NETWORK } from "../src/lib/config";
import { candidateGroups, PACK_PRICE_CEILING, packPolicy, parseMachines } from "../src/lib/packs";
import { machineIsCore, packPage } from "../src/server/packCards";
import { listPacks } from "../src/server/packs";

const res = await fetch(`${CC_API}/api/machines`);
const body = await res.json();
const names = Object.fromEntries(
  (body.machines ?? []).flatMap((m: { code?: string; name?: string }) => (m.code && m.name ? [[m.code, m.name]] : [])),
);
const policy = packPolicy(NETWORK);
const groups = candidateGroups(parseMachines(body), PACK_PRICE_CEILING, names, policy.partnerMachines);
for (const group of groups) {
  for (const pack of group) {
    const core = await machineIsCore(pack.code);
    const page = await packPage(pack.code, undefined);
    console.log(
      `$${pack.price}\t${pack.code}\t${core ? "core" : "NOT core"}\t${page ? `${page.items.length} cards read` : "page unreadable"}`,
    );
  }
}
console.log("offered:", (await listPacks()).map((p) => `$${p.price} ${p.code}`).join(", "));
