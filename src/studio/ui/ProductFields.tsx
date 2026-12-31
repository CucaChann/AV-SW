/** Version, light source, color, finish and data source of one product, wherever it is being chosen. */
import { useState } from "react";
import { inColor, inVersion } from "../catalog/colors";
import { resolveProduct } from "../catalog/resolve";
import type { LightOption } from "../catalog/types";
import type { ProductChoice } from "../model/types";
import { IesError, parseIes } from "../photometry/ies";
import { addIes, pruneIes } from "../model/operations";
import { useStudio, useStudioState } from "./context";
import { Field, IconButton, NumberInput, Select } from "./controls";
import { pickTextFiles, type TextFile } from "./files";
import { Icon } from "./icons";
import { BeamMark, CctDot } from "./marks";
import { lightSourceLabel, switchFamily } from "./productView";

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
  return (
    <>
      {line && line.families.length > 1 ? (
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
      ) : compact ? (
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
                  <small>{optionFacts(item).join(" · ")}</small>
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
            {family.cctOptions.map((cctK) => (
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
        <Field label="Finish">
          <Select value={choice.finish} onChange={(finish) => onChange({ ...choice, finish })}>
            {family.finishes.map((finish) => (
              <option key={finish}>{finish}</option>
            ))}
          </Select>
        </Field>
      ) : null}
      <DataSource choice={choice} onChange={onChange} />
    </>
  );
}

/** Where the light's numbers come from, and the way to replace them with the maker's own file. */
function DataSource({ choice, onChange }: { choice: ProductChoice; onChange(choice: ProductChoice): void }) {
  const { catalog, store } = useStudio();
  const { document } = useStudioState();
  const [problem, setProblem] = useState("");
  const product = resolveProduct(catalog, choice, document.ies);
  const { family, option, assumptions } = product;
  const loaded = document.ies.find((file) => file.id === choice.iesId);
  const citations = [option.citation, option.measuredCitation].filter((item) => item !== undefined);

  const load = async () => {
    const [file] = await pickTextFiles(".ies,.IES");
    if (!file) return;
    const id = storeIes(file);
    if (typeof id === "string") onChange({ ...choice, iesId: id });
  };
  const storeIes = (file: TextFile) => {
    try {
      parseIes(file.text);
    } catch (error) {
      setProblem(error instanceof IesError ? `${file.name}: ${error.message}` : `${file.name} isn't an IES file`);
      return null;
    }
    setProblem("");
    let id = "";
    store.change((doc) => {
      const added = addIes(doc, { name: file.name, text: file.text });
      id = added.id;
      return added.document;
    });
    return id;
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
      {citations.map((citation) => (
        <CitationNote key={`${citation.url}${citation.locator}`} citation={citation} />
      ))}
      {option.orderCode ? (
        <p>
          Order code on the sheet: <code>{option.orderCode}</code>
        </p>
      ) : null}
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
