/** Version, light source, color, finish and data source of one product, wherever it is being chosen. */
import { useState } from "react";
import { inColor, inVersion } from "../catalog/colors";
import { aboutHolder, holderName, holderOf, holdersFor, lampsFor, takesLamps } from "../catalog/lamps";
import { chosenFamily, resolveProduct } from "../catalog/resolve";
import type { LightFamily, LightOption } from "../catalog/types";
import type { ProductChoice } from "../model/types";
import { addIes, pruneIes } from "../model/operations";
import { capitalize } from "../report/format";
import { uniqueCitations } from "../report/library";
import { useStudio, useStudioState } from "./context";
import { Field, IconButton, NumberInput, Select } from "./controls";
import { iesProblem, pickTextFiles } from "./files";
import { Icon } from "./icons";
import { BeamMark, CctDot } from "./marks";
import { lampLabel, lightSourceLabel, switchFamily, withLamp, withoutLamp } from "./productView";

const whole = (value: number) => Math.round(value).toLocaleString("en-US");
const watts = (value: number) => (value < 10 ? value.toFixed(1).replace(/\.0$/, "") : String(Math.round(value)));

/** Numbers of one version, in the order lighting people read them. */
export function optionFacts(option: LightOption) {
  return [
    option.beamDeg && option.form !== "linear" ? `${Math.round(option.beamDeg)}°` : null,
    option.lumensPerFt ? `${whole(option.lumensPerFt)} lm/ft` : option.lumens ? `${whole(option.lumens)} lm` : null,
    option.wattsPerFt ? `${watts(option.wattsPerFt)} W/ft` : option.watts ? `${watts(option.watts)} W` : null,
    option.cri ? `CRI ${option.cri}` : null,
  ].filter((fact) => fact !== null);
}

export function ProductFields({ choice, onChange, compact }: { choice: ProductChoice; onChange(choice: ProductChoice): void; compact?: boolean }) {
  const { catalog, lines } = useStudio();
  const family = catalog.get(choice.familyId);
  if (!family) return <p className="st-empty">This version of the catalog doesn't have the product any more. Pick another one from the Lights panel.</p>;
  const line = lines.find((item) => item.families.some((entry) => entry.id === family.id));
  const option = family.options.find((item) => item.id === choice.optionId) ?? family.options[0];
  const generic = family.review === "generic" ? choice.generic : undefined;
  // Some versions aren't sold in every color temperature of their family.
  const { cctOptions } = chosenFamily(catalog, choice) ?? family;
  const holder = family.lamp ? holderOf(catalog, { family, option }, choice) : generic && takesLamps(family) ? family : null;
  /** For a light that is placed, one list of lamps says more than light source and version by themselves. */
  const byLamp = holder !== null && (generic !== undefined || compact === true);
  return (
    <>
      {byLamp ? <LampField choice={choice} holder={holder} onChange={onChange} /> : null}
      {family.lamp && holder ? <HolderFields choice={choice} option={option} holder={holder} onChange={onChange} /> : null}
      {line && line.families.length > 1 && !(byLamp && family.lamp) ? (
        <Field label="Light source">
          <Select value={family.id} onChange={(id) => onChange(switchFamily(choice, family, catalog.get(id) ?? family))}>
            {line.families.map((item) => (
              <option key={item.id} value={item.id}>
                {lightSourceLabel(item)}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      {generic ? (
        <div className="st-row">
          {option.beamDeg ? (
            <Field label="Beam">
              <NumberInput value={generic.beamDeg} min={5} max={170} suffix="°" onCommit={(beamDeg) => onChange({ ...choice, generic: { ...generic, beamDeg } })} />
            </Field>
          ) : null}
          <Field label={option.form === "linear" ? "Lumens per ft" : "Lumens"}>
            <NumberInput value={generic.lumens} min={0} max={20000} onCommit={(lumens) => onChange({ ...choice, generic: { ...generic, lumens } })} />
          </Field>
          <Field label={option.form === "linear" ? "Watts per ft" : "Watts"}>
            <NumberInput value={generic.watts} min={0} max={500} step={0.1} onCommit={(value) => onChange({ ...choice, generic: { ...generic, watts: value } })} />
          </Field>
        </div>
      ) : byLamp ? null : compact ? (
        <Field label="Version">
          <Select value={option.id} onChange={(optionId) => onChange(inVersion(family, choice, optionId))}>
            {family.options.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </Select>
        </Field>
      ) : (
        <ul className="st-options" role="radiogroup" aria-label="Version">
          {family.options.map((item) => (
            <li key={item.id}>
              <button type="button" role="radio" aria-checked={item.id === option.id} className={item.id === option.id ? "is-active" : ""} onClick={() => onChange(inVersion(family, choice, item.id))}>
                <BeamMark catalog={catalog} family={family} option={item} size={26} />
                <span>
                  {item.label}
                  <small>{optionFacts(resolveProduct(catalog, inVersion(family, choice, item.id)).option).join(" · ")}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {family.cctOptions.length > 1 ? (
        <div className="st-field">
          <span>Color temperature</span>
          <div className="st-ccts" role="radiogroup" aria-label="Color temperature">
            {cctOptions.map((cctK) => (
              <button key={cctK} type="button" role="radio" aria-checked={cctK === choice.cctK} className={cctK === choice.cctK ? "is-active" : ""} onClick={() => onChange(inColor(family, choice, cctK))}>
                <CctDot cctK={cctK} />
                {cctK}
              </button>
            ))}
          </div>
        </div>
      ) : family.cctRange ? (
        <p className="st-note">
          <CctDot cctK={family.cctRange[0]} />
          <CctDot cctK={family.cctRange[1]} />
          {family.colorMode === "warm-dim"
            ? `Warms from ${family.cctRange[1]} to ${family.cctRange[0]} K as it dims`
            : `${family.cctRange[0]} to ${family.cctRange[1]} K, set for each scene under Controls`}
        </p>
      ) : null}
      {family.finishes.length > 1 ? (
        <Field label={family.lamp ? "Lamp finish" : "Finish"}>
          <Select value={choice.finish} onChange={(finish) => onChange({ ...choice, finish })}>
            {family.finishes.map((finish) => (
              <option key={finish}>{finish}</option>
            ))}
          </Select>
        </Field>
      ) : null}
      <Ordering option={option} />
      <DataSource choice={choice} onChange={onChange} />
    </>
  );
}

/** The lamp in a light whose maker isn't chosen yet: a real one, or typed-in numbers. */
function LampField({ choice, holder, onChange }: { choice: ProductChoice; holder: LightFamily; onChange(choice: ProductChoice): void }) {
  const { catalog } = useStudio();
  const lamps = lampsFor(catalog, holder.id);
  if (lamps.length === 0) return null;
  const keyOf = ({ familyId, optionId }: Pick<ProductChoice, "familyId" | "optionId">) => `${familyId} ${optionId}`;
  const pick = (key: string) => {
    const lamp = lamps.find(({ family, option }) => keyOf({ familyId: family.id, optionId: option.id }) === key);
    onChange(lamp ? withLamp(choice, holder, lamp) : withoutLamp(choice, holder));
  };
  return (
    <Field label="Lamp">
      <Select value={choice.generic ? "" : keyOf(choice)} onChange={pick}>
        <option value="">None yet, my own numbers</option>
        {lamps.map((lamp) => {
          const key = keyOf({ familyId: lamp.family.id, optionId: lamp.option.id });
          return (
            <option key={key} value={key}>
              {lampLabel(lamp)}
            </option>
          );
        })}
      </Select>
    </Field>
  );
}

/** What a lamp is screwed into, until the real light is chosen. */
function HolderFields({ choice, option, holder, onChange }: { choice: ProductChoice; option: LightOption; holder: LightFamily; onChange(choice: ProductChoice): void }) {
  const { catalog } = useStudio();
  const finish = choice.holder?.finish ?? holder.finishes[0] ?? "";
  const change = (familyId: string) => {
    const finishes = catalog.get(familyId)?.finishes ?? [];
    onChange({ ...choice, holder: { familyId, finish: finishes.includes(finish) ? finish : (finishes[0] ?? "") } });
  };
  return (
    <>
      <div className="st-row">
        <Field label="Goes into">
          <Select value={holder.id} onChange={change}>
            {holdersFor(option).map((id) => (
              <option key={id} value={id}>
                {capitalize(holderName(id))}
              </option>
            ))}
          </Select>
        </Field>
        {holder.finishes.length > 1 ? (
          <Field label="Its finish">
            <Select value={finish} onChange={(next) => onChange({ ...choice, holder: { familyId: holder.id, finish: next } })}>
              {holder.finishes.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </Select>
          </Field>
        ) : null}
      </div>
      <p className="st-note">{aboutHolder(option, holder.id)}.</p>
    </>
  );
}

/** Code, power supply and notes for the order. What nobody should miss stands in the open. */
function Ordering({ option: { orderCode, packageCode, supply, orderingNotes = [] } }: { option: LightOption }) {
  if (!orderCode && !packageCode && !supply && orderingNotes.length === 0) return null;
  const remarks = orderingNotes.filter(({ warning }) => !warning);
  return (
    <>
      {orderingNotes.map(({ text, warning }) =>
        warning ? (
          <p key={text} className="st-note is-warning">
            {text}
          </p>
        ) : null,
      )}
      <details className="st-source">
        <summary>
          <Icon name="chevron" size={14} />
          {supply ? "Ordering and power supply" : "Ordering"}
        </summary>
        {orderCode ? (
          <p>
            Order code on the sheet: <code>{orderCode}</code>
          </p>
        ) : packageCode ? (
          <p>
            Package on the sheet: <code>{packageCode}</code>, one part of the full code
          </p>
        ) : null}
        {supply ? <p>Order the power supply too: {supply.text}</p> : null}
        {remarks.length > 0 ? (
          <ul className="st-assumptions">
            {remarks.map(({ text }) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        ) : null}
        {uniqueCitations([...(supply ? [supply.citation] : []), ...orderingNotes.map(({ citation }) => citation)]).map((citation, i) => (
          <CitationNote key={i} citation={citation} />
        ))}
      </details>
    </>
  );
}

/** The documents behind the numbers of one version. Often one place in one document gives both the output and the beam. */
export const sourcesOf = ({ citation, measuredCitation }: LightOption) => uniqueCitations([citation, measuredCitation].filter((item) => item !== undefined));

/** Where the light's numbers come from, and the way to replace them with the maker's own file. */
function DataSource({ choice, onChange }: { choice: ProductChoice; onChange(choice: ProductChoice): void }) {
  const { catalog, store } = useStudio();
  const { document } = useStudioState();
  const [problem, setProblem] = useState("");
  const product = resolveProduct(catalog, choice, document.ies);
  const { family, option, assumptions } = product;
  const loaded = document.ies.find((file) => file.id === choice.iesId);

  const load = async () => {
    const [file] = await pickTextFiles(".ies,.IES");
    if (!file) return;
    const trouble = iesProblem(file);
    setProblem(trouble);
    if (trouble) return;
    let iesId = "";
    // Not an undo step of its own: giving a light this beam is.
    store.adjust((doc) => {
      const added = addIes(doc, file);
      iesId = added.id;
      return added.document;
    });
    onChange({ ...choice, iesId });
  };

  return (
    <details className="st-source">
      <summary>
        <Icon name="chevron" size={14} />
        {loaded ? "Beam from the maker's IES file" : family.review === "generic" ? "Placeholder: use your own numbers" : "Sources and beam data"}
      </summary>
      {assumptions.length > 0 ? (
        <ul className="st-assumptions">
          {assumptions.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      ) : null}
      {sourcesOf(option).map((citation, i) => (
        <CitationNote key={i} citation={citation} />
      ))}
      {option.notes ? <p>About this version: {option.notes}</p> : null}
      {family.review === "proposed" ? <p>Read from public spec sheets by an AI agent and not yet checked by a person. Confirm before ordering.</p> : null}
      {loaded ? (
        <p className="st-file">
          <span>{loaded.name}</span>
          <IconButton
            icon="close"
            label="Go back to catalog data"
            onClick={() => {
              const { iesId: _iesId, ...rest } = choice;
              onChange(rest);
              store.adjust(pruneIes);
            }}
          />
        </p>
      ) : (
        <button type="button" className="st-link" onClick={() => void load()}>
          Load an IES file for exact light
        </button>
      )}
      {family.iesUrls?.length && !loaded ? (
        <p>
          The maker offers them on{" "}
          <a href={family.iesUrls[0]} target="_blank" rel="noreferrer">
            {new URL(family.iesUrls[0]).hostname.replace(/^www\./, "")}
          </a>
        </p>
      ) : null}
      {problem ? (
        <p className="is-problem" role="alert">
          {problem}
        </p>
      ) : null}
    </details>
  );
}

export function CitationNote({ citation }: { citation: { title: string; url: string; locator: string; excerpt?: string } }) {
  return (
    <div className="st-citation">
      <a href={citation.url} target="_blank" rel="noreferrer">
        {citation.title}
      </a>
      <small>{citation.locator}</small>
      {citation.excerpt ? <q>{citation.excerpt}</q> : null}
    </div>
  );
}
