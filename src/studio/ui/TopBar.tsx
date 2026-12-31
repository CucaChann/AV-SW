/** Room name, undo and the big actions. */
import type { Quality } from "../engine/studioEngine";
import { hasPlan } from "../scene/shell";
import { useStudio, useStudioState } from "./context";
import { CommitInput, IconButton, Menu, MenuItem } from "./controls";
import { Icon } from "./icons";
import { Lamp } from "./StartScreen";

export type TopBarProps = {
  quality: Quality;
  onQuality(quality: Quality): void;
  onOpenFile(): void;
  onSaveFile(): void;
};

const QUALITIES: ReadonlyArray<{ value: Quality; label: string; detail: string }> = [
  { value: "high", label: "Best picture", detail: "For computers with a graphics card" },
  { value: "balanced", label: "Balanced", detail: "For laptops and tablets" },
  { value: "fast", label: "Fast", detail: "Fewer reflections, softer edges" },
];

export function TopBar({ quality, onQuality, onOpenFile, onSaveFile }: TopBarProps) {
  const { store, openDialog } = useStudio();
  const { document, canUndo, canRedo } = useStudioState();
  const lightAll = hasPlan(document.room) ? "Light the rooms" : "Light this room";
  return (
    <header className="st-topbar">
      <button type="button" className="st-brand" onClick={() => openDialog("start")} title="All rooms" aria-label="All rooms">
        <Lamp />
        <span>Rooms</span>
      </button>
      <div className="st-roomname">
        <CommitInput
          value={document.name}
          label="Room name"
          onCommit={(name) => (name.trim() ? store.change((doc) => ({ ...doc, name: name.trim() })) : false)}
        />
      </div>
      <IconButton icon="undo" label="Undo (Ctrl+Z)" disabled={!canUndo} onClick={() => store.undo()} />
      <IconButton icon="redo" label="Redo (Ctrl+Shift+Z)" disabled={!canRedo} onClick={() => store.redo()} />
      <span className="st-spacer" />
      <nav className="st-actions-bar" aria-label="Actions">
        <IconButton text icon="wand" label={lightAll} onClick={() => openDialog("auto")} />
        <IconButton text icon="report" label="Schedules" onClick={() => openDialog("schedule")} />
        <IconButton text icon="camera" label="Photo" onClick={() => openDialog("photo")} />
        <IconButton text icon="export" label="Export" onClick={() => openDialog("export")} />
      </nav>
      <Menu label="More" button={<Icon name="more" />}>
        {(close) => {
          const then = (action: () => void) => () => {
            close();
            action();
          };
          const units = document.view.units;
          return (
            <>
              <div className="st-menu-actions">
                <MenuItem icon="wand" label={lightAll} onClick={then(() => openDialog("auto"))} />
                <MenuItem icon="report" label="Schedules" onClick={then(() => openDialog("schedule"))} />
                <MenuItem icon="camera" label="Photo" onClick={then(() => openDialog("photo"))} />
                <MenuItem icon="export" label="Export" onClick={then(() => openDialog("export"))} />
                <hr />
              </div>
              <MenuItem icon="open" label="Open a room file" onClick={then(onOpenFile)} />
              <MenuItem icon="save" label="Save to a file" onClick={then(onSaveFile)} />
              <hr />
              {(["imperial", "metric"] as const).map((system) => (
                <MenuItem
                  key={system}
                  label={system === "imperial" ? "Feet and footcandles" : "Meters and lux"}
                  checked={units === system}
                  onClick={then(() => store.adjust((doc) => ({ ...doc, view: { ...doc.view, units: system } })))}
                />
              ))}
              <hr />
              {QUALITIES.map((item) => (
                <MenuItem key={item.value} label={item.label} detail={item.detail} checked={quality === item.value} onClick={then(() => onQuality(item.value))} />
              ))}
              <hr />
              <MenuItem icon="help" label="Shortcuts and about" onClick={then(() => openDialog("about"))} />
            </>
          );
        }}
      </Menu>
    </header>
  );
}
