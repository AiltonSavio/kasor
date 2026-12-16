import type { Pack } from "./packs";

export function rippedFrom(list: readonly Pack[], code: string | undefined): Pack | undefined {
  return code ? list.find((p) => p.code === code) : undefined;
}
