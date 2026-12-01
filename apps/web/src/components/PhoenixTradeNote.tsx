import type { PhoenixAccountStatus } from "@/lib/phoenix";
import { phoenixTicketNote } from "@/lib/phoenixWords";

/** Under a mainnet trade on the ticket: where the trade runs, and the one-time account a wallet new to Phoenix pays for. */
export function PhoenixTradeNote({ status, solPrice }: { status?: PhoenixAccountStatus; solPrice?: bigint }) {
  const note = phoenixTicketNote({ status, solPrice });
  return (
    <p className="sim-note">
      {note.title ? (
        <>
          <strong>{note.title}</strong>{" "}
        </>
      ) : null}
      {note.text}
    </p>
  );
}
