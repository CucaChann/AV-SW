/** Tools and panels along the left edge; along the bottom on phones. */
import type { PanelId } from "./context";
import { useStudio } from "./context";
import { Icon, type IconName } from "./icons";

export const PANELS: ReadonlyArray<{ id: PanelId; label: string; key: string; icon: IconName }> = [
  { id: "lights", label: "Lights", key: "L", icon: "downlight" },
  { id: "linear", label: "Linear", key: "K", icon: "linear" },
  { id: "furnish", label: "Furnish", key: "F", icon: "sofa" },
  { id: "room", label: "Room", key: "R", icon: "room" },
  { id: "controls", label: "Controls", key: "Z", icon: "scenes" },
];

export function ToolRail() {
  const { tool, setTool, panel, openPanel } = useStudio();
  const button = (label: string, key: string, icon: IconName, active: boolean, onClick: () => void) => (
    <button key={label} type="button" className={active ? "is-active" : ""} aria-pressed={active} title={`${label} (${key})`} onClick={onClick}>
      <Icon name={icon} />
      <span>{label}</span>
    </button>
  );
  return (
    <nav className="st-rail" aria-label="Tools">
      {button("Select", "V", "select", tool.kind === "select" && panel === null, () => {
        setTool({ kind: "select" });
        openPanel(null);
      })}
      <hr />
      {PANELS.map((item) => button(item.label, item.key, item.icon, panel === item.id, () => openPanel(panel === item.id ? null : item.id)))}
      <hr />
      {button("Meter", "M", "meter", tool.kind === "meter", () => setTool({ kind: tool.kind === "meter" ? "select" : "meter" }))}
    </nav>
  );
}
