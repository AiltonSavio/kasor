"use client";

import { DEMO_SWITCH_NAMES, DEMO_SWITCHES, type DemoSwitches } from "@/lib/checkout/demoLook";
import "./choices.css";

/** The demo app's switches for the window's look: one row of options each, the first being the window without it. */
export function LookSwitches({
  value,
  onChange,
}: {
  value: DemoSwitches;
  onChange: (next: DemoSwitches) => void;
}) {
  return (
    <div className="choice-switches">
      {DEMO_SWITCH_NAMES.map((name) => (
        <fieldset key={name} className="choice-switch">
          <legend>{DEMO_SWITCHES[name].label}</legend>
          <div className="choice-options">
            {Object.entries(DEMO_SWITCHES[name].options).map(([option, words]) => (
              <label key={option}>
                <input
                  type="radio"
                  name={`look-${name}`}
                  value={option}
                  checked={value[name] === option}
                  onChange={() => onChange({ ...value, [name]: option })}
                />
                <span>{words}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ))}
    </div>
  );
}
