/** Swatches for one surface or part. */
import { finishesFor, getFinish, type Finish, type FinishUse } from "../scene/finishes";
import { useStudio } from "./context";
import { Menu } from "./controls";
import { Icon } from "./icons";
import { finishStyle } from "./marks";

export function FinishPicker({ label, value, uses, onChange }: { label: string; value: string; uses: FinishUse[]; onChange(id: string): void }) {
  const { base } = useStudio();
  const finish = getFinish(value);
  const offered = uses.flatMap((use) => finishesFor(use)).filter((item, index, all) => all.findIndex((other) => other.id === item.id) === index);
  return (
    <div className="st-finish">
      <Menu
        panel
        label={`${label}: ${finish.label}`}
        align="right"
        button={
          <>
            <i className="st-swatch" style={finishStyle(finish.id, base)} />
            <span>
              <small>{label}</small>
              {finish.label}
            </span>
            <Icon name="down" size={12} />
          </>
        }
      >
        {(close) => (
          <div className="st-swatches" role="radiogroup" aria-label={label}>
            {offered.map((item: Finish) => (
              <button
                key={item.id}
                type="button"
                role="radio"
                aria-checked={item.id === finish.id}
                className={item.id === finish.id ? "is-active" : ""}
                onClick={() => {
                  onChange(item.id);
                  close();
                }}
              >
                <i className="st-swatch" style={finishStyle(item.id, base)} />
                {item.label}
              </button>
            ))}
          </div>
        )}
      </Menu>
    </div>
  );
}
