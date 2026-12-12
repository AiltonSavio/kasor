import { useState } from "react";
import { Button } from "@/components/Button";
import { Rip3D, type Rip3DProps } from "@/components/rip3d/Rip3D";
import { direct } from "./direction";
import { editions } from "./shots";
import "./study.css";
import "./cinema.css";

const options = ["current", ...editions] as const;
type Props = {
  initial: string | null;
  run: number;
  finished: boolean;
  replay: () => void;
  rip: Rip3DProps;
  imageUrl: string;
};
export default function Cinema({ initial, run, finished, replay, rip }: Props) {
  const [choice, choose] = useState(() => options.find((mode) => mode === initial) ?? "mint");
  return (
    <div data-cinema={choice}>
      <nav aria-label="Replay opening" className="opening-options">
        {options.map((option) => (
          <Button
            size="chip"
            selected={choice === option}
            key={option}
            onClick={() => {
              choose(option);
              replay();
            }}
          >
            {option}
          </Button>
        ))}
      </nav>
      {!finished && (
        <Rip3D key={run} {...rip} study={choice === "current" ? async () => undefined : direct(choice)} />
      )}
    </div>
  );
}
