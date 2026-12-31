/** The plan editor. When it fails, what was done on the plan isn't lost: it can be opened again. */
import { useRef, useState } from "react";
import { Button } from "../controls";
import { PlanEditor, type FinishedPlan, type PlanEditorProps } from "./PlanEditor";
import { Rescue } from "./Rescue";
import { Problem, Simple } from "./Simple";

type Props = Omit<PlanEditorProps, "onKeep" | "worked"> & { /** Gives up on the plan after a failure. */ onLeave(): void };

export function SafeEditor({ onLeave, ...given }: Props) {
  /** The plan as it was shown last. */
  const kept = useRef<FinishedPlan | null>(null);
  const [rescued, setRescued] = useState<FinishedPlan | null>(null);
  return (
    <Rescue
      instead={(retry) => (
        <Simple title="Floor plan" onBack={onLeave}>
          <Problem text="Something went wrong here. Your plan is kept as it was before the last step.">
            <Button
              primary
              onClick={() => {
                setRescued(kept.current);
                retry();
              }}
            >
              Go on with the plan
            </Button>
            <Button onClick={onLeave}>Leave</Button>
          </Problem>
        </Simple>
      )}
    >
      <PlanEditor
        {...given}
        {...rescued}
        worked={rescued !== null}
        onKeep={(plan) => {
          kept.current = plan;
        }}
      />
    </Rescue>
  );
}
