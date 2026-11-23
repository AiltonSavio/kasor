import type { Pack } from "@/lib/packs";
import { PackArt } from "./PackArt";

/** The pack torn in two along a jagged line, light between the halves. CSS only; the halves fly apart and fade. */
export function Tear({ pack, accent }: { pack: Pack; accent: string }) {
  return (
    <div className="tear" aria-hidden="true">
      <span className="tear-rays" />
      <span className="tear-light" />
      <div className="tear-half tear-left">
        <PackArt pack={pack} accent={accent} />
      </div>
      <div className="tear-half tear-right">
        <PackArt pack={pack} accent={accent} />
      </div>
    </div>
  );
}
