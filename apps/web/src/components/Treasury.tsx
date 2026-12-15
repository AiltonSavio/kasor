import type { ComponentProps } from "react";
import { preloadTreasury } from "@/lib/stageArt";

/** The treasury a Card stands in. Its picture is asked for with the page. */
export function Treasury({ className, ...rest }: ComponentProps<"div">) {
  preloadTreasury();
  return <div className={className ? `${className} treasury` : "treasury"} {...rest} />;
}
