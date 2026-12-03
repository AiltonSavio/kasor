import { type EffectCallback, useEffect, useEffectEvent } from "react";

export function useOnChange<T>(value: T, onChange: (value: T) => ReturnType<EffectCallback>) {
  const run = useEffectEvent(onChange);
  useEffect(() => run(value), [value]);
}
