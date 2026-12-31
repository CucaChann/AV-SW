/** Taking the room to Blender, Unity, Unreal or another copy of the studio. */
import { useState } from "react";
import { useStudio, useStudioState } from "../context";
import { Button, Dialog } from "../controls";
import { roomFile, saveFile, slug } from "../files";

type Job = "blender" | "glb" | "room";

export function ExportDialog({ onClose }: { onClose(): void }) {
  const { engine, base, notify } = useStudio();
  const { document } = useStudioState();
  const [busy, setBusy] = useState<Job | null>(null);
  const [problem, setProblem] = useState("");

  const run = async (job: Job) => {
    setBusy(job);
    setProblem("");
    try {
      const saved = await make(job);
      if (saved) notify(`${saved} saved`);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The file couldn't be made");
    } finally {
      setBusy(null);
    }
  };

  const make = async (job: Job) => {
    if (job === "room") {
      const { name, data } = roomFile(document);
      return (await saveFile(name, data)) && name;
    }
    if (!engine?.plan || !engine.geometry) throw new Error("The room is still loading. Try again in a moment.");
    // The exporters are large and most visits don't need them.
    const { buildBlenderKit, buildExportScene, exportGlb, modelFiles } = await import("../../export");
    const { plan, geometry } = engine;
    const input = { document, geometry, plan, assetBase: base, models: modelFiles(base) };
    if (job === "glb") {
      const { scene, dispose } = await buildExportScene(input);
      try {
        const name = `${slug(document.name)}.glb`;
        return (await saveFile(name, new Blob([await exportGlb(scene)], { type: "model/gltf-binary" }))) && name;
      } finally {
        dispose();
      }
    }
    const { clientWidth, clientHeight } = engine.canvas;
    const kit = await buildBlenderKit({ ...input, camera: { ...engine.rig.pose(), aspect: clientWidth / clientHeight }, exposure: engine.currentExposure });
    const name = `${slug(document.name)}-blender.zip`;
    return (await saveFile(name, new Blob([kit], { type: "application/zip" }))) && name;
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
