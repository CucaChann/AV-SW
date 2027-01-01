/** Which version of a light it is: a list, or for a light with very many of them one row for each thing they differ in. */
import { useMemo } from "react";
import { inVersion } from "../catalog/colors";
import { resolveProduct } from "../catalog/resolve";
import type { LightFamily, LightOption } from "../catalog/types";
import type { ProductChoice } from "../model/types";
import { useStudio } from "./context";
import { Field, Select } from "./controls";
import { BeamMark } from "./marks";
import { alsoChanged, versionParts, withPart } from "./versionParts";

const whole = (value: number) => Math.round(value).toLocaleString("en-US");
const watts = (value: number) => (value < 10 ? value.toFixed(1).replace(/\.0$/, "") : String(Math.round(value)));

/** Numbers of one version, in the order lighting people read them. */
function optionFacts(option: LightOption) {
  return [
    option.beamDeg && option.form !== "linear" ? `${Math.round(option.beamDeg)}°` : null,
    option.lumensPerFt ? `${whole(option.lumensPerFt)} lm/ft` : option.lumens ? `${whole(option.lumens)} lm` : null,
    option.wattsPerFt ? `${watts(option.wattsPerFt)} W/ft` : option.watts ? `${watts(option.watts)} W` : null,
    option.cri ? `CRI ${option.cri}` : null,
  ].filter((fact) => fact !== null);
}

export function VersionFields({
  family,
  option,
  choice,
  onChange,
  compact,
}: {
  family: LightFamily;
  option: LightOption;
  choice: ProductChoice;
  onChange(choice: ProductChoice): void;
  compact?: boolean;
}) {
  const { catalog } = useStudio();
  const parts = useMemo(() => versionParts(family), [family]);
  const pick = (optionId: string) => onChange(inVersion(family, choice, optionId));
  const about = (item: LightOption) => (
    <>
      <BeamMark catalog={catalog} family={family} option={item} size={26} />
      <span>
        {item.label}
        <small>{optionFacts(resolveProduct(catalog, inVersion(family, choice, item.id)).option).join(" · ")}</small>
      </span>
    </>
  );

  if (parts) {
    const rows = parts.map((part) => {
      const now = part.of.get(option.id)!;
      const values = part.values.map((value) => {
        const version = value === now ? option : withPart(family, parts, option, part, value);
        return { value, id: version.id, other: alsoChanged(parts, part, option, version).join(", ") };
      });
      return { name: part.name, now, values };
    });
    if (compact) {
      return (
        <div className="st-row is-parts">
          {rows.map(({ name, now, values }) => (
            <Field key={name} label={name}>
              <Select value={now} onChange={(value) => pick(values.find((item) => item.value === value)!.id)}>
                {values.map(({ value, other }) => (
                  <option key={value} value={value}>
                    {other ? `${value} (with ${other})` : value}
                  </option>
                ))}
              </Select>
            </Field>
          ))}
        </div>
      );
    }
    return (
      <>
        {rows.map(({ name, now, values }) => (
          <div key={name} className="st-field">
            <span>{name}</span>
            <div className="st-parts" role="radiogroup" aria-label={name}>
              {values.map(({ value, id, other }) => (
                <button
                  key={value}
                  type="button"
                  role="radio"
                  aria-checked={value === now}
                  className={value === now ? "is-active" : other ? "is-other" : ""}
                  title={other ? `Comes with ${other}` : undefined}
                  onClick={() => pick(id)}
                >
                  {value}
                </button>
              ))}
            </div>
          </div>
        ))}
        <p className="st-version">{about(option)}</p>
      </>
    );
  }
  if (compact) {
    return (
      <Field label="Version">
        <Select value={option.id} onChange={pick}>
          {family.options.map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
        </Select>
      </Field>
    );
  }
  return (
    <ul className="st-options" role="radiogroup" aria-label="Version">
      {family.options.map((item) => (
        <li key={item.id}>
          <button type="button" role="radio" aria-checked={item.id === option.id} className={item.id === option.id ? "is-active" : ""} onClick={() => pick(item.id)}>
            {about(item)}
          </button>
        </li>
      ))}
    </ul>
  );
}
