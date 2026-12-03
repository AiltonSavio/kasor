const KEY = "kasor:holder";
let memory: string | undefined;

function fresh(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
}

function stored(): string | undefined {
  try {
    const value = localStorage.getItem(KEY);
    return value && /^[0-9a-f]{32}$/.test(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function readOrMake(): string {
  const existing = stored();
  if (existing) return existing;
  const made = fresh();
  try {
    localStorage.setItem(KEY, made);
    return stored() ?? made;
  } catch {
    return made;
  }
}

export async function holderKey(): Promise<string> {
  if (memory) return memory;
  if (typeof localStorage === "undefined") {
    memory = fresh();
    return memory;
  }
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  memory = locks ? await locks.request("kasor:holder", async () => readOrMake()) : readOrMake();
  return memory;
}
