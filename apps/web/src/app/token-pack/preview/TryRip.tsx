import Image from "next/image";
import { useRef, useState } from "react";
import { Button } from "@/components/Button";
import { Rip3D } from "@/components/rip3d/Rip3D";
import type { Pack } from "@/lib/packs";
import { showQuietly } from "@/lib/quietFocus";
import { SAMPLE_CARD } from "@/lib/sampleCard";
import { tokenSeal } from "@/lib/tokenMedallion";

const sample = { ...SAMPLE_CARD, details: [] };
export function TryRip({ pack, image, color }: { pack?: Pack; image?: string; color: string }) {
  const [step, setStep] = useState<"idle" | "rip" | "card">("idle");
  const dialog = useRef<HTMLDialogElement>(null);

  return (
    <>
      <Button
        size="small"
        disabled={!pack}
        onClick={() => {
          if (dialog.current) showQuietly(dialog.current);
          setStep("rip");
        }}
      >
        Try the rip
      </Button>
      <dialog ref={dialog} className="studio-rip" aria-label="Sample Reveal" onClose={() => setStep("idle")}>
        {step === "rip" && pack && (
          <Rip3D
            price={pack.price}
            category={pack.category.label}
            sealPath={tokenSeal(image).path}
            sealImage={image}
            accent={color}
            card={sample}
            getSlabRect={() => undefined}
            onHandOver={() => {}}
            onDone={() => setStep("card")}
          />
        )}
        {step === "card" && (
          <div className="studio-card">
            <Image width={240} height={330} unoptimized src={sample.imageUrl} alt={sample.name} />
            <h3>Sample Reveal · {sample.name}</h3>
            <p>No Card was purchased. No tokens were sent.</p>
            <Button onClick={() => setStep("rip")}>Try again</Button>
            <Button onClick={() => dialog.current?.close()}>Done</Button>
          </div>
        )}
      </dialog>
    </>
  );
}
