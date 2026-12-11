import { coinRoutes } from "@/server/coinRoutes";

export const dynamic = "force-dynamic";

export const GET = (request: Request) => coinRoutes.trending(request);
