/** On the start screen: begin with a floor plan. */
import { Button } from "../controls";
import { PlanIcon } from "./icons";
import { pickDrawing } from "./PlanImport";
import "./plan.css";

/** `onPlan` gets the drawing, or null for an empty sheet. */
export function PlanOffer({ onPlan }: { onPlan(file: File | null): void }) {
  const touch = window.matchMedia("(pointer: coarse)").matches;
  return (
    <section className="pl-offer" aria-label="Start from a floor plan">
      <Sketch />
      <div>
        <h2>Start from a floor plan</h2>
        <p>
          {touch ? "Choose a PDF, a DXF file or a picture of a plan." : "Choose a PDF, a DXF file or a picture of a plan, or drop it anywhere on this page."} Its walls, doors, windows and rooms are found for you. You correct them, then light the whole floor in 3D. The file
          stays on this {touch ? "device" : "computer"}.
        </p>
        <div className="st-inline">
          <Button primary icon="open" onClick={() => void pickDrawing().then((file) => file && onPlan(file))}>
            Choose a file
          </Button>
          <button type="button" className="st-button" onClick={() => onPlan(null)}>
            <PlanIcon name="pencil" size={16} />
            Draw one yourself
          </button>
        </div>
      </div>
    </section>
  );
}

const LIGHTS = [[70, 62], [118, 62], [70, 104], [118, 104], [192, 58], [234, 58], [192, 130], [234, 130]];

/** A plan with its lights on. */
const Sketch = () => (
  <svg viewBox="0 0 300 180" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <defs>
      <radialGradient id="pl-pool">
        <stop offset="0" stopColor="#ffcf8f" stopOpacity="0.55" />
        <stop offset="1" stopColor="#ffb765" stopOpacity="0" />
      </radialGradient>
      <clipPath id="pl-inside">
        <path d="M40 30H154V152H40ZM160 30H262V90H160ZM160 96H262V152H160Z" />
      </clipPath>
    </defs>
    <g clipPath="url(#pl-inside)">
      {LIGHTS.map(([x, y]) => (
        <circle key={`${x} ${y}`} cx={x} cy={y} r="36" fill="url(#pl-pool)" />
      ))}
    </g>
    <path d="M37 27H265V155H37Z M157 27V60 M157 84V112 M157 136V155 M157 93H206 M230 93H265" fill="none" stroke="#dedad2" strokeWidth="6" />
    <path d="M70 27H122M265 46V74M265 112V138M37 74V118" fill="none" stroke="#7fd3ff" strokeWidth="6" />
    <path d="M157 84H181A24 24 0 00157 60M157 112H133A24 24 0 00157 136M206 93V117A24 24 0 00230 93" fill="none" stroke="#dedad2" strokeWidth="1.2" opacity="0.8" />
    {LIGHTS.map(([x, y]) => (
      <circle key={`${x} ${y}`} cx={x} cy={y} r="2.6" fill="#fff3df" />
    ))}
  </svg>
);
