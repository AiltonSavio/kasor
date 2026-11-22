export type Fields = Record<string, unknown>;

export interface Logger {
  info(event: string, fields?: Fields): void;
  warn(event: string, fields?: Fields): void;
  error(event: string, fields?: Fields): void;
}

const replacer = (_: string, value: unknown) => (typeof value === "bigint" ? value.toString() : value);

/** One JSON object per line, so a user service's journal can be filtered by `event`. Never pass key material. */
export function jsonLogger(
  write: (line: string) => void = (line) => process.stdout.write(`${line}\n`),
): Logger {
  const emit =
    (level: string) =>
    (event: string, fields: Fields = {}) =>
      write(JSON.stringify({ t: new Date().toISOString(), level, event, ...fields }, replacer));
  return { info: emit("info"), warn: emit("warn"), error: emit("error") };
}

export type LogRecord = { level: "info" | "warn" | "error"; event: string; fields: Fields };

/** A logger that keeps what it was given, for tests. */
export function recordingLogger(): Logger & { records: LogRecord[] } {
  const records: LogRecord[] = [];
  const at =
    (level: LogRecord["level"]) =>
    (event: string, fields: Fields = {}) => {
      records.push({ level, event, fields });
    };
  return { records, info: at("info"), warn: at("warn"), error: at("error") };
}
