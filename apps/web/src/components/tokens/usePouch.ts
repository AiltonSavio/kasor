import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { decorate } from "@/app/token-pack/preview/theme";
import { appearanceRead } from "@/lib/data/appearance";
import { packArtFor } from "@/lib/packArt";
import type { Draft } from "@/lib/tokenPack/community";
import type { PackArtwork } from "../PackArt";

export function usePouch(pack?: PackArtwork, draft?: Draft) {
  const { data } = useQuery({ ...appearanceRead(draft?.mint ?? ""), enabled: !!draft && !draft.logo });
  const { color, ground, finish, title, wrapper, logo } = draft ?? {};
  const mark = logo || data?.image;
  const design = useMemo(
    () =>
      color && ground && finish && title !== undefined && wrapper !== undefined
        ? { color, ground, finish, title, wrapper, mark }
        : undefined,
    [color, ground, finish, title, wrapper, mark],
  );
  const [art, setArt] = useState<{ base: string; design: typeof design; src: string }>();
  const base = pack && packArtFor({ price: pack.price, name: pack.name, category: pack.category.label });
  useEffect(() => {
    let active = true;
    setArt(undefined);
    if (base && design)
      void decorate(base, design)
        .then((src) => {
          if (active) setArt({ base, design, src });
        })
        .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [base, design]);
  return art && art.base === base && art.design === design ? art.src : undefined;
}
