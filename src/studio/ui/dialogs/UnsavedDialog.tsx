/** Asks before another room takes the place of one that is nowhere but on this page. */
import { useState } from "react";
import { Button, Dialog } from "../controls";
import type { RoomKeeper } from "../keeper";

export function UnsavedDialog({ keeper, onOpen, onClose }: { keeper: RoomKeeper; /** Goes on to the other room. */ onOpen(): void; onClose(): void }) {
  const [problem, setProblem] = useState("");
  const save = async () => {
    try {
      if (await keeper.toFile()) onOpen();
    } catch {
      setProblem("The room couldn't be saved there. Try another place.");
    }
  };
  return (
    <Dialog
      title="Save this room first?"
      onClose={onClose}
      footer={
        <>
          <Button onClick={onOpen}>Open the other room anyway</Button>
          <Button primary icon="save" onClick={() => void save()}>
            Save to a file
          </Button>
        </>
      }
    >
      <p>This browser can't keep "{keeper.store.document.name}". If you don't save it to a file, your changes are lost when the other room opens.</p>
      {problem ? (
        <p className="is-problem" role="alert">
          {problem}
        </p>
      ) : null}
    </Dialog>
  );
}
