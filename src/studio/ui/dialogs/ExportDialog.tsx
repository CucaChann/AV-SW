/** Taking the room to Blender, Unity, Unreal or another copy of the studio. */
import { useState } from "react";
import type { StudioEngine } from "../../engine/studioEngine";
import { wordList } from "../../report/format";
import { useStudio, useStudioState } from "../context";
import { Button, Dialog } from "../controls";
import { saveFile, slug } from "../files";

type Job = "blender" | "glb" | "room";

type Saved = {
  name: string;
  /** Furniture whose file couldn't be loaded. */
  missing: string[];
};

/** What to say once a file is saved, including what isn't in it. */
export function savedMessage({ name, missing }: Saved) {
  if (missing.length === 0) return `${name} saved`;
  const left = missing.length > 3 ? `${missing.length} pieces of furniture` : wordList(missing);
  return `${name} saved without ${left}. The furniture files couldn't be loaded.`;
}

/** White balance and brightness come from the finished light. After half a minute it goes without. */
async function lightReady(engine: StudioEngine) {
  for (let i = 0; i < 100 && !engine.settled; i += 1) await new Promise((resolve) => window.setTimeout(resolve, 300));
}

export function ExportDialog({ onSaveRoom, onClose }: { /** Gives the name of the room's file, or null when the person cancels. */ onSaveRoom(): Promise<string | null>; onClose(): void }) {
  const { engine, base, notify } = useStudio();
  const { document } = useStudioState();
  const [busy, setBusy] = useState<Job | null>(null);
  const [problem, setProblem] = useState("");

  const run = async (job: Job) => {
    setBusy(job);
    setProblem("");
    try {
      const saved = await make(job);
      if (saved) notify(savedMessage(saved));
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The file couldn't be made");
    } finally {
      setBusy(null);
    }
  };

  /** Null when the person closed the save window. */
  const make = async (job: Job): Promise<Saved | null> => {
    if (job === "room") {
      const name = await onSaveRoom();
      return name ? { name, missing: [] } : null;
    }
    if (!engine?.plan || !engine.geometry) throw new Error("The room is still loading. Try again in a moment.");
    // The exporters are large and most visits don't need them.
    const [{ buildBlenderKit, buildExportScene, exportGlb, modelFiles }] = await Promise.all([import("../../export"), lightReady(engine)]);
    const { plan, geometry, averages } = engine;
    const input = { document, geometry, plan, averages, assetBase: base, models: modelFiles(base) };
    if (job === "glb") {
      const { scene, missing, dispose } = await buildExportScene(input);
      try {
        const name = `${slug(document.name)}.glb`;
        return (await saveFile(name, new Blob([await exportGlb(scene)], { type: "model/gltf-binary" }))) ? { name, missing } : null;
      } finally {
        dispose();
      }
    }
    const { clientWidth, clientHeight } = engine.canvas;
    const { file, missing } = await buildBlenderKit({ ...input, camera: { ...engine.rig.pose(), fov: engine.rig.perspective.fov, aspect: clientWidth / clientHeight }, exposure: engine.currentExposure });
    const name = `${slug(document.name)}-blender.zip`;
    return (await saveFile(name, new Blob([file], { type: "application/zip" }))) ? { name, missing } : null;
  };

  const offers: Array<{ job: Job; title: string; detail: string }> = [
    {
      job: "blender",
      title: "Blender scene",
      detail: "A zip with the room, furniture, finishes and every light at its real output, color and beam. Unzip it and run the included script in Blender 4.2 or newer to get photoreal renders.",
    },
    { job: "glb", title: "3D file for Unity, Unreal and viewers", detail: "One .glb file with the room, finishes and spot lights. Linear lights glow but don't light the room there; the Blender zip has their details." },
    { job: "room", title: "Room file", detail: "Everything in this room, to open here again or send to someone." },
  ];
  return (
    <Dialog title="Export" onClose={onClose}>
      <ul className="st-offers">
        {offers.map(({ job, title, detail }) => (
          <li key={job}>
            <div>
              <h3>{title}</h3>
              <p>{detail}</p>
            </div>
            <Button primary={job === "blender"} icon="export" disabled={busy !== null} onClick={() => void run(job)}>
              {busy === job ? "Working" : "Save"}
            </Button>
          </li>
        ))}
      </ul>
      {problem ? (
        <p className="st-problem" role="alert">
          {problem}
        </p>
      ) : null}
    </Dialog>
  );
}
