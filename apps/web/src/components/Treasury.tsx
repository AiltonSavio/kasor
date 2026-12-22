import type { ComponentProps } from "react";
import "./card-light.css";

/** Where a Card stands on its own screen, lit in its rarity's colour (`--tier`), or plainly while that isn't known. */
export function Treasury({ className, ...rest }: ComponentProps<"div">) {
  return <div className={className ? `${className} treasury` : "treasury"} {...rest} />;
}
