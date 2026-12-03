import type { PhoenixAccountStatus } from "@/lib/phoenix";
import { phoenixTicketNote } from "@/lib/phoenixWords";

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
