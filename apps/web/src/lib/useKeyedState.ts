import { useCallback, useState } from "react";

type Key = string | number | boolean | undefined | null;

export function useKeyedState<K extends Key, V>(key: K) {
  const [held, setHeld] = useState<{ key: K; value: V | undefined }>({ key, value: undefined });
  if (!Object.is(held.key, key)) setHeld({ key, value: undefined });
  const value = Object.is(held.key, key) ? held.value : undefined;
  const set = useCallback(
    (next: V | undefined | ((was: V | undefined) => V | undefined)) =>
      setHeld((was) => {
        if (!Object.is(was.key, key)) return was;
        const value =
          typeof next === "function" ? (next as (was: V | undefined) => V | undefined)(was.value) : next;
        return Object.is(value, was.value) ? was : { key, value };
      }),
    [key],
  );
  return [value, set] as const;
}
