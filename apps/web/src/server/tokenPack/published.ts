import { cache } from "react";
import { type Published, pageApi } from "@/lib/tokenPack/community";
import { originServer } from "../host";

export const publishedPage = cache(
  async (id: string, social = false): Promise<(Published & { socialArt?: string }) | undefined> => {
    if (!/^[a-f0-9]{32}$/.test(id)) return;
    const request = new Request(`http://origin${pageApi}?id=${id}${social ? "&social=1" : ""}`);
    const origin = originServer();
    const response = origin
      ? await origin.fetch(request)
      : await (await import("../checkout/runtime")).handleCheckout(request);
    if (response.ok) return response.json();
  },
);
