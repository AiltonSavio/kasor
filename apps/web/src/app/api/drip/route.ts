import { NETWORKS } from "@/lib/config";
import { sharedObjects } from "@/server/host";
import { keySource } from "@/server/serverKey";
import { visitorAddress } from "@/server/visitor";

export const dynamic = "force-dynamic";

const notFound = () => Response.json({ error: "Not found" }, { status: 404 });

let drip: ((wallet: string, ip: string) => Promise<import("@/server/drip").DripResult>) | undefined;

export async function POST(request: Request) {
  if (process.env.NEXT_PUBLIC_NETWORK === "mainnet") return notFound();
  const funderKey = keySource(process.env, "DRIP_FUNDER_KEY");
  if (!funderKey) {
    return Response.json(
      { status: "failed", message: "Starter funds are not switched on for this server." },
      { status: 503 },
    );
  }
  const { wallet } = ((await request.json().catch(() => ({}))) as { wallet?: string }) ?? {};
  const ip = visitorAddress(request);

  const mod = await import("@/server/drip");
  if (!drip) {
    const dripChain = await import("@/server/drip-chain");
    const num = (name: string, fallback: number) => {
      const v = Number(process.env[name]);
      return Number.isFinite(v) && v > 0 ? v : fallback;
    };
    drip = mod.createDrip({
      config: {
        ...mod.DEFAULT_DRIP,
        lamports: BigInt(Math.round(num("DRIP_SOL", 0.02) * 1_000_000_000)),
        usdc: BigInt(Math.round(num("DRIP_USDC", Number(mod.DEFAULT_DRIP.usdc)))),
        perIpPerHour: num("DRIP_PER_IP_PER_HOUR", mod.DEFAULT_DRIP.perIpPerHour),
        perDay: num("DRIP_PER_DAY", mod.DEFAULT_DRIP.perDay),
        minFunderLamports: BigInt(Math.round(num("DRIP_FUNDER_MIN_SOL", 0.5) * 1_000_000_000)),
      },
      store:
        sharedObjects()?.drip ??
        (process.env.DRIP_STATE_FILE
          ? mod.createFileStore(process.env.DRIP_STATE_FILE)
          : mod.createMemoryStore()),
      chain: dripChain.createDripChain({
        rpcUrl: process.env.ATTESTOR_RPC_URL ?? process.env.RPC_UPSTREAM_URL ?? NETWORKS.devnet.rpc,
        funderKey,
      }),
    });
  }
  const result = await drip(wallet ?? "", ip);
  return Response.json(result, { status: mod.DRIP_HTTP[result.status] });
}
