import { useRef, useState } from "react";
import { Button } from "@/components/Button";
import { GlowSlab } from "@/components/GlowSlab";
import { RipOverlay } from "@/components/RipOverlay";
import { preloadScene } from "@/components/ripPreload";
import type { Pack } from "@/lib/packs";
import type { PackMark } from "@/lib/pouchFace";
import { showQuietly } from "@/lib/quietFocus";
import { SAMPLE_CARD } from "@/lib/sampleCard";

const card = { ...SAMPLE_CARD, address: "studio-sample", insuredValue: undefined, rarity: "Rare" };
const facts = [
  { label: "Year", value: "1999" },
  { label: "Grade", value: "BGS 7.5" },
];

export function TryRip({ pack, seal, mint }: { pack?: Pack; seal: PackMark; mint: string }) {
  const [step, setStep] = useState<"idle" | "loading" | "rip" | "handover">("idle");
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <Button
        ref={trigger}
        size="small"
        disabled={!pack}
        pending={step === "loading"}
        onClick={async () => {
          if (!pack || step !== "idle") return;
          // A delivered Card whose scene is not up in the burst's time hands over and closes. A real rip loads the
          // scene while the pack is paid for; the sample has no payment, so it loads the scene before it opens.
          setStep("loading");
          await preloadScene(pack, seal, window.matchMedia("(prefers-reduced-motion: reduce)").matches);
          if (dialog.current) showQuietly(dialog.current);
          setStep("rip");
        }}
      >
        Try the rip
      </Button>
      <dialog
        ref={dialog}
        className="studio-rip"
        aria-label="Sample Reveal"
        onClose={() => {
          setStep("idle");
          // The busy button lost the focus while the scene loaded, so the dialog has none to give back.
          trigger.current?.focus();
        }}
      >
        {(step === "rip" || step === "handover") && pack && (
          <>
            <div
              className="card-page-slab"
              data-card={card.address}
              style={{ visibility: step === "handover" ? "visible" : "hidden" }}
            >
              <GlowSlab
                card={card.address}
                name={card.name}
                url={card.imageUrl}
                ribbonFrom={{ destination: mint }}
              />
            </div>
            <RipOverlay
              active={{
                id: 1,
                pack,
                ...seal,
                destination: mint,
                stage: "delivered",
                stayOnPage: true,
                reveal: { card },
                facts,
              }}
              reduced={window.matchMedia("(prefers-reduced-motion: reduce)").matches}
              onHandOver={() => setStep("handover")}
              onDone={() => dialog.current?.close()}
            />
          </>
        )}
      </dialog>
    </>
  );
}
