"use client";
import { type ReactNode, useState } from "react";
import { Button } from "../Button";
import { Dialog } from "../Dialog";

/** A quiet button that opens what the room keeps out of the way. */
export function RoomMore({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="quiet" className="room-more" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {title}
      </Button>
      <Dialog open={open} title={title} onClose={() => setOpen(false)}>
        {children}
      </Dialog>
    </>
  );
}
