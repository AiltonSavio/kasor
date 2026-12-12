import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { decorate } from "@/app/token-pack/preview/theme";
import { appearanceRead } from "@/lib/data/appearance";
import { packArtFor } from "@/lib/packArt";
import type { Draft } from "@/lib/tokenPack/community";
import type { PackArtwork } from "../PackArt";

export function usePouch(pack?: PackArtwork, draft?: Draft) {
  const { data } = useQuery({ ...appearanceRead(draft?.mint ?? ""), enabled: !!draft && !draft.logo });
  const [art, setArt] = useState<string>();
  const base = pack && packArtFor({ price: pack.price, name: pack.name, category: pack.category.label });
  useEffect(() => {
    let active = true;
    setArt(undefined);
    if (base && draft)
      void decorate(base, { ...draft, mark: draft.logo || data?.image })
        .then((src) => {
          if (active) setArt(src);
        })
        .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [base, draft, data?.image]);
  return art;
}
