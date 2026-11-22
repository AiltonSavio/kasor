import { type Address, getCompiledTransactionMessageDecoder, type ReadonlyUint8Array } from "@solana/kit";

/** Decodes the message of a version 0 transaction; throws for any other version. */
export function decodeV0Message(bytes: ReadonlyUint8Array) {
  const message = getCompiledTransactionMessageDecoder().decode(bytes);
  if (message.version !== 0) throw new Error(`expected a version 0 transaction, found ${message.version}`);
  return message;
}

type V0Message = ReturnType<typeof decodeV0Message>;

/**
 * Every account an instruction's `accountIndices` can point at: the static accounts, then the writable accounts loaded
 * from each lookup table in order, then the readonly ones. A table the caller does not know is an error, so nothing is
 * ever resolved against a table whose content was not given.
 */
export function resolveAccounts(message: V0Message, tables: Record<Address, Address[]>): Address[] {
  const loaded = (pick: "writableIndexes" | "readonlyIndexes") =>
    (message.addressTableLookups ?? []).flatMap((lookup) => {
      const addresses = tables[lookup.lookupTableAddress];
      if (!addresses)
        throw new Error(
          `the transaction uses lookup table ${lookup.lookupTableAddress}, which is not the given one`,
        );
      return lookup[pick].map((index) => {
        const resolved = addresses[index];
        if (!resolved) throw new Error(`lookup index ${index} is outside table ${lookup.lookupTableAddress}`);
        return resolved;
      });
    });
  return [...message.staticAccounts, ...loaded("writableIndexes"), ...loaded("readonlyIndexes")];
}
