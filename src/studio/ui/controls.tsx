/** Small building blocks shared by every panel. */
import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { formatLength, parseLength, type UnitSystem } from "../model/units";
import { Icon, type IconName } from "./icons";

export function IconButton({
  icon,
  label,
  onClick,
  active,
  disabled,
  text,
}: {
  icon: IconName;
  label: string;
  onClick(): void;
  active?: boolean;
  disabled?: boolean;
  /** Show the label next to the icon. */
  text?: boolean;
}) {
  return (
    <button type="button" className={`st-iconbutton${active ? " is-active" : ""}${text ? " has-text" : ""}`} onClick={onClick} disabled={disabled} aria-label={label} aria-pressed={active} title={label}>
      <Icon name={icon} />
      {text ? <span>{label}</span> : null}
    </button>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  wide,
}: {
  value: T;
  options: ReadonlyArray<{ value: T; label: string; icon?: IconName; title?: string }>;
  onChange(value: T): void;
  label: string;
  wide?: boolean;
}) {
  return (
    <div className={`st-segmented${wide ? " is-wide" : ""}`} role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          className={option.value === value ? "is-active" : ""}
          title={option.title ?? option.label}
          onClick={() => onChange(option.value)}
        >
          {option.icon ? <Icon name={option.icon} size={16} /> : null}
          {option.label ? <span>{option.label}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="st-field">
      <span>{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

export function Select({ value, onChange, children, label }: { value: string; onChange(value: string): void; children: ReactNode; label?: string }) {
  return (
    <span className="st-select">
      <select value={value} onChange={(event) => onChange(event.target.value)} aria-label={label}>
        {children}
      </select>
      <Icon name="down" size={14} />
    </span>
  );
}

/** Text box that commits on Enter or when focus leaves, and restores bad input. */
export function CommitInput({
  value,
  onCommit,
  label,
  placeholder,
  numeric,
  suffix,
}: {
  value: string;
  /** Return false to reject the text. */
  onCommit(text: string): boolean | void;
  label?: string;
  placeholder?: string;
  numeric?: boolean;
  suffix?: string;
}) {
  const [text, setText] = useState<string | null>(null);
  const [bad, setBad] = useState(false);
  const commit = () => {
    if (text === null) return;
    const accepted = text === value || onCommit(text) !== false;
    setBad(!accepted);
    if (accepted) setText(null);
  };
  return (
    <span className={`st-input${bad ? " is-bad" : ""}`}>
      <input
        value={text ?? value}
        aria-label={label}
        aria-invalid={bad}
        placeholder={placeholder}
        inputMode={numeric ? "decimal" : undefined}
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          setText(event.target.value);
          setBad(false);
        }}
        onBlur={() => {
          commit();
          setText(null);
          setBad(false);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
          if (event.key === "Escape") {
            setText(null);
            setBad(false);
          }
          event.stopPropagation();
        }}
      />
      {suffix ? <i>{suffix}</i> : null}
    </span>
  );
}

export function LengthInput({
  value,
  units,
  min = 0,
  max = 100,
  onCommit,
  label,
}: {
  value: number;
  units: UnitSystem;
  min?: number;
  max?: number;
  onCommit(meters: number): void;
  label?: string;
}) {
  return (
    <CommitInput
      value={formatLength(value, units)}
      label={label}
      onCommit={(text) => {
        const meters = parseLength(text, units);
        if (meters === null || !Number.isFinite(meters)) return false;
        onCommit(Math.min(max, Math.max(min, meters)));
        return true;
      }}
    />
  );
}

export function NumberInput({ value, min, max, step = 1, onCommit, label, suffix }: { value: number; min: number; max: number; step?: number; onCommit(value: number): void; label?: string; suffix?: string }) {
  const digits = step < 1 ? 2 : 0;
  return (
    <CommitInput
      numeric
      value={String(Number(value.toFixed(digits)))}
      label={label}
      suffix={suffix}
      onCommit={(text) => {
        const number = Number(text.replace(",", "."));
        if (!Number.isFinite(number) || text.trim() === "") return false;
        onCommit(Math.min(max, Math.max(min, number)));
        return true;
      }}
    />
  );
}

/** Slider whose drag is one continuous edit: `onSettle` runs when it is let go. */
export function Slider({
  value,
  min,
  max,
  step,
  onChange,
  onSettle,
  label,
  track,
  valueText,
}: {
  value: number;
  min: number;
  max: number;
  step: number;
  onChange(value: number): void;
  onSettle?(): void;
  label: string;
  /** CSS background for the track, for example a color temperature ramp. */
  track?: string;
  valueText?: string;
}) {
  const share = max > min ? ((value - min) / (max - min)) * 100 : 0;
  const style = { "--fill": `${share}%`, ...(track ? { "--track": track } : {}) } as CSSProperties;
  return (
    <input
      className={`st-slider${track ? " has-track" : ""}`}
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      style={style}
      aria-label={label}
      aria-valuetext={valueText}
      onChange={(event) => onChange(Number(event.target.value))}
      onPointerUp={onSettle}
      onKeyUp={onSettle}
      onBlur={onSettle}
      onKeyDown={(event) => event.stopPropagation()}
    />
  );
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange(value: boolean): void; label: string }) {
  return (
    <label className="st-toggle">
      <input type="checkbox" role="switch" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span aria-hidden="true" />
      {label}
    </label>
  );
}

export function Section({ title, children, actions, open = true }: { title: string; children: ReactNode; actions?: ReactNode; open?: boolean }) {
  const [shown, setShown] = useState(open);
  const id = useId();
  return (
    <section className={`st-section${shown ? "" : " is-closed"}`}>
      <header>
        <button type="button" onClick={() => setShown(!shown)} aria-expanded={shown} aria-controls={id}>
          <Icon name="down" size={14} />
          <h3>{title}</h3>
        </button>
        {actions}
      </header>
      {shown ? <div id={id}>{children}</div> : null}
    </section>
  );
}

/**
 * Button that opens a small menu, or a `panel` of settings; closes on an outside
 * press or Escape. One that `stays` lets the room be used meanwhile.
 */
export function Menu({
  button,
  children,
  label,
  align = "right",
  panel,
  stays,
}: {
  button: ReactNode;
  children(close: () => void): ReactNode;
  label: string;
  align?: "left" | "right";
  panel?: boolean;
  stays?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      const target = event.target as Element;
      if (root.current?.contains(target) || (stays && !target.closest(".st-menu"))) return;
      setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      root.current?.querySelector("button")?.focus();
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("keydown", escape, true);
    };
  }, [open, stays]);
  return (
    <div className="st-menu" ref={root}>
      <button type="button" className={`st-iconbutton has-text${open ? " is-active" : ""}`} aria-haspopup={panel ? "dialog" : "menu"} aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen(!open)}>
        {button}
      </button>
      {open ? (
        <div className={`st-menu-list is-${align}${panel ? " is-panel" : ""}`} role={panel ? "dialog" : "menu"} aria-label={label}>
          {children(() => setOpen(false))}
        </div>
      ) : null}
    </div>
  );
}

export function MenuItem({ icon, label, detail, onClick, disabled, checked }: { icon?: IconName; label: string; detail?: string; onClick(): void; disabled?: boolean; checked?: boolean }) {
  return (
    <button type="button" role={checked === undefined ? "menuitem" : "menuitemradio"} aria-checked={checked} onClick={onClick} disabled={disabled}>
      {checked === undefined ? icon ? <Icon name={icon} size={16} /> : null : <Icon name={checked ? "check" : (icon ?? "blank")} size={16} />}
      <span>
        {label}
        {detail ? <small>{detail}</small> : null}
      </span>
    </button>
  );
}

/** Window over the studio. The browser keeps the focus inside and closes it on Escape. */
export function Dialog({ title, children, onClose, wide, footer }: { title: string; children: ReactNode; onClose(): void; wide?: boolean; footer?: ReactNode }) {
  const root = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = root.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={root}
      className={`st-dialog${wide ? " is-wide" : ""}`}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onPointerDown={(event) => {
        if (event.target === root.current) onClose();
      }}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div>
        <header>
          <h2 id={id}>{title}</h2>
          <IconButton icon="close" label="Close" onClick={onClose} />
        </header>
        <div className="st-dialog-body">{children}</div>
        {footer ? <footer>{footer}</footer> : null}
      </div>
    </dialog>
  );
}

export function Button({ children, onClick, icon, primary, disabled, wide }: { children: ReactNode; onClick(): void; icon?: IconName; primary?: boolean; disabled?: boolean; wide?: boolean }) {
  return (
    <button type="button" className={`st-button${primary ? " is-primary" : ""}${wide ? " is-wide" : ""}`} onClick={onClick} disabled={disabled}>
      {icon ? <Icon name={icon} size={16} /> : null}
      {children}
    </button>
  );
}
