/** Lighting scenes as an engraved wall keypad. */
import { formatClock } from "../daylight/sun";
import { automaticWhiteBalance } from "../light/assemble";
import { cctToCss } from "../photometry/color";
import { useStudio, useStudioState } from "./context";
import { Icon } from "./icons";

export function SceneKeypad() {
  const { store, engine, openPanel, panel } = useStudio();
  const { document } = useStudioState();
  const plan = engine?.plan;
  return (
    <div className="st-keypad">
      <div role="radiogroup" aria-label="Lighting scenes">
        {document.scenes.map((scene, index) => {
          const active = scene.id === document.activeSceneId;
          const light = plan ? cctToCss(automaticWhiteBalance(plan.layers, scene, null)) : "#ffb765";
          return (
            <button
              key={scene.id}
              type="button"
              role="radio"
              aria-checked={active}
              className={active ? "is-active" : ""}
              title={index < 9 ? `${scene.name} (${index + 1})` : scene.name}
              onClick={() => store.adjust((doc) => ({ ...doc, activeSceneId: scene.id }))}
            >
              <i style={{ background: light, color: light }} />
              {scene.name}
              {scene.outdoors ? <small>{formatClock(scene.outdoors.time, document.view.units === "metric")}</small> : null}
            </button>
          );
        })}
      </div>
      <button type="button" className={`is-edit${panel === "controls" ? " is-active" : ""}`} aria-label="Edit scenes" title="Edit scenes" onClick={() => openPanel(panel === "controls" ? null : "controls")}>
        <Icon name="scenes" />
      </button>
    </div>
  );
}
