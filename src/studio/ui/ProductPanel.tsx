/** Finding, configuring and placing lights: recessed, track and decorative in one panel, linear in another. */
import { useDeferredValue, useMemo, useState } from "react";
import { sameVersion } from "../catalog/colors";
import { FORMS, isHangingLine } from "../catalog/forms";
import { holderName, withArticle } from "../catalog/lamps";
import { chosenVersion } from "../catalog/resolve";
import type { LightFamily } from "../catalog/types";
import { canLightArt, fillCeiling, fitSlots, lightArt, washWall, type Applied } from "../layout/apply";
import { ART_AIMING_DEG, SPACING_CRITERION } from "../layout/rules";
import { canReplace, defaultChoice, replaceProduct } from "../model/operations";
import type { ProductChoice, StudioDocument } from "../model/types";
import { formatAbout, formatLength } from "../model/units";
import { inSentence } from "../model/zones";
import { tagList } from "../report/format";
import type { Citation } from "../catalog/types";
import { roomOf } from "../scene/roomOf";
import { hasPlan } from "../scene/shell";
import { surfacePart } from "../scene/surfaceNames";
import { favoriteBrands } from "./brandChoice";
import { useGeometry, useRoom, useStudio, useStudioState } from "./context";
import { Button, Field, IconButton, Menu, MenuItem, Section, Select } from "./controls";
import { Icon } from "./icons";
import { BeamMark } from "./marks";
import { ProductFields } from "./ProductFields";
import { beamRange, brandsOf, groupsOf, lightSourceLabel, outputRange, searchLines, startingWith, type ProductLine } from "./productView";

const isLinear = ({ group }: ProductLine) => group === "Linear";

/**
 * Lines that are there at once. Each has a picture of its beam, which takes a moment to
 * work out, so the others follow without holding up the room or what is being typed.
 */
const FIRST = 40;
const NONE: ProductLine[] = [];

export function ProductPanel({ linear }: { linear: boolean }) {
  const { lines, tool } = useStudio();
  const [text, setText] = useState("");
  const [brand, setBrand] = useState("");
  const [group, setGroup] = useState<LightFamily["group"] | "">("");
  // Reopening the panel while placing something returns to that product.
  const placing = tool.kind === "fixture" || tool.kind === "run" ? tool.product : null;
  const [choice, setChoice] = useState<ProductChoice | null>(placing);

  const [offered, others] = useMemo(
    () =>
      [true, false].map((here) => {
        const all = lines.filter((line) => (isLinear(line) === linear) === here);
        return startingWith(all, favoriteBrands(brandsOf(all).map((item) => item.brand)));
      }),
    [lines, linear],
  );
  const brands = useMemo(() => brandsOf(offered), [offered]);
  const found = useMemo(() => searchLines(offered, others, { text, brand, groups: group ? [group] : undefined }), [offered, others, text, brand, group]);
  const shown = useDeferredValue(found, NONE) === found ? found : found.slice(0, FIRST);
  const open = choice && lines.find((line) => line.families.some((family) => family.id === choice.familyId));

  if (choice && open) return <ProductDetail line={open} choice={choice} onChoice={setChoice} onBack={() => setChoice(null)} linear={isLinear(open)} />;
  return (
    <div className="st-panel-body">
      <div className="st-search">
        <Icon name="search" size={16} />
        <input type="search" value={text} placeholder={linear ? "Search linear light" : "Search lights"} aria-label="Search products" onChange={(event) => setText(event.target.value)} />
      </div>
      <div className="st-filters">
        <Select value={brand} onChange={setBrand} label="Brand">
          <option value="">All brands</option>
          {brands.map((item) => (
            <option key={item.brand} value={item.brand}>
              {item.brand} ({item.count})
            </option>
          ))}
        </Select>
        {linear ? null : (
          <Select value={group} onChange={(value) => setGroup(value as LightFamily["group"] | "")} label="Type">
            <option value="">All types</option>
            {groupsOf(offered).map((item) => (
              <option key={item}>{item}</option>
            ))}
          </Select>
        )}
      </div>
      <InThisRoom linear={linear} />
      <ul className="st-products">
        {shown.map((line) => (
          <li key={line.id}>
            <LineRow line={line} away={isLinear(line) !== linear} onOpen={() => setChoice(defaultChoice(line.families[0]))} />
          </li>
        ))}
      </ul>
      {found.length === 0 ? <p className="st-empty">Nothing matches. Try fewer words, or another brand.</p> : null}
    </div>
  );
}

function LineRow({ line, away, onOpen }: { line: ProductLine; away: boolean; onOpen(): void }) {
  const { catalog } = useStudio();
  const [family] = line.families;
  const facts = [outputRange(line), beamRange(line)].filter(Boolean).join(", ");
  const sources = line.families.length > 1 ? `${line.families.length} light sources` : lightSourceLabel(family);
  return (
    <button type="button" className="st-product" onClick={onOpen}>
      <BeamMark catalog={catalog} family={family} option={family.options[0]} />
      <span>
        <small>
          {line.brand}
          {away ? <i>{isLinear(line) ? "Linear" : "Lights"}</i> : null}
        </small>
        <b>{line.name}</b>
        <em>{[facts, sources].filter(Boolean).join(" · ")}</em>
      </span>
    </button>
  );
}

/** What is already placed, grouped by product, so it can be found and selected. */
function InThisRoom({ linear }: { linear: boolean }) {
  const { store, catalog } = useStudio();
  const { document, selection } = useStudioState();
  const items = linear ? document.runs : document.fixtures;
  const groups = useMemo(() => {
    const map = new Map<string, { key: string; name: string; detail: string; tags: string[]; ids: string[] }>();
    for (const item of linear ? document.runs : document.fixtures) {
      const { familyId, optionId, holder } = item.product;
      const family = catalog.get(familyId);
      const key = [familyId, optionId, holder?.familyId].join("/");
      const version = family?.options.find((option) => option.id === optionId)?.label;
      const group = map.get(key) ?? {
        key,
        name: family ? (family.review === "generic" ? family.name : `${family.brand} ${family.name}`) : "Unknown product",
        detail: [version, holder && family?.lamp && `for ${withArticle(holderName(holder.familyId))}`].filter(Boolean).join(", "),
        tags: [],
        ids: [],
      };
      group.tags.push(item.tag);
      group.ids.push(item.id);
      map.set(key, group);
    }
    return [...map.values()];
  }, [document.runs, document.fixtures, catalog, linear]);
  if (items.length === 0) return null;
  const kind = linear ? ("run" as const) : ("fixture" as const);
  return (
    <Section title={`${hasPlan(document.room) ? "In the home" : "In this room"} (${items.length})`} open={false}>
      <ul className="st-inroom">
        {groups.map((group) => (
          <li key={group.key}>
            <button
              type="button"
              className={selection?.kind === kind && group.ids.includes(selection.id) ? "is-active" : ""}
              onClick={() => {
                // Clicking again steps through the ones that are alike.
                const at = selection?.kind === kind ? group.ids.indexOf(selection.id) : -1;
                store.select({ kind, id: group.ids[(at + 1) % group.ids.length] });
              }}
            >
              <b>{group.ids.length}</b>
              <span>
                {group.name}
                <small>{group.detail}</small>
              </span>
              <i>{tagList(group.tags)}</i>
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function ProductDetail({ line, choice, onChoice, onBack, linear }: { line: ProductLine; choice: ProductChoice; onChoice(choice: ProductChoice): void; onBack(): void; linear: boolean }) {
  const { store, catalog, tool, setTool, notify } = useStudio();
  const { document, selection } = useStudioState();
  const family = catalog.get(choice.familyId) ?? line.families[0];
  const placing = tool.kind === "fixture" || tool.kind === "run";

  const update = (next: ProductChoice) => {
    if (choice.iesId && !sameVersion(choice, next)) notify("The IES file was for the other version, so this one uses catalog numbers");
    onChoice(next);
    if (placing) setTool({ kind: linear ? "run" : "fixture", product: next });
  };

  const selected =
    selection?.kind === "fixture" && !linear
      ? document.fixtures.find((item) => item.id === selection.id)
      : selection?.kind === "run" && linear
        ? document.runs.find((item) => item.id === selection.id)
        : undefined;
  const fits = selected !== undefined && canReplace(document, selected, choice, catalog);
  const option = chosenVersion(catalog, choice)?.option;
  /** Nothing hangs on cables in millwork. */
  const edges = linear && option !== undefined && !isHangingLine(option);
  const alike = selected
    ? [...document.fixtures, ...document.runs].filter((item) => sameVersion(item.product, selected.product) && canReplace(document, item, choice, catalog)).map((item) => item.id)
    : [];

  return (
    <div className="st-panel-body">
      <header className="st-detail-head">
        <IconButton icon="back" label="Back to all products" onClick={onBack} />
        <div>
          <small>{line.brand}</small>
          <h3>{line.name}</h3>
        </div>
      </header>
      <p className="st-description">{family.description}</p>
      <ProductFields choice={choice} onChange={update} />
      <div className="st-actions">
        <Button primary wide icon="plus" onClick={() => setTool({ kind: linear ? "run" : "fixture", product: choice })}>
          {linear ? "Place it" : "Place one by one"}
        </Button>
        {linear ? null : <LayoutMenu choice={choice} />}
        {edges ? <FitMenu choice={choice} /> : null}
        {selected && !fits ? <p className="st-note">This can't be mounted where {selected.tag} is.</p> : null}
        {selected && fits ? (
          <>
            <Button wide icon="swap" onClick={() => store.change((doc) => replaceProduct(doc, [selected.id], choice, catalog))}>
              Swap into {selected.tag}
            </Button>
            {alike.length > 1 ? (
              <Button
                wide
                icon="swap"
                onClick={() => {
                  store.change((doc) => replaceProduct(doc, alike, choice, catalog));
                  notify(`Replaced ${alike.length} lights like ${selected.tag}`);
                }}
              >
                Swap all {alike.length} like {selected.tag}
              </Button>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}

/** Walls shorter than this have no room for a row of lights, metres. */
const SHORT_WALL = 0.9;

/** Runs a layout step and says what it did. */
function useApply() {
  const { store, notify } = useStudio();
  return <T extends Applied & { citation?: Citation }>(make: (document: StudioDocument) => T, message: (result: T) => string, nothing: string, citation?: Citation) => {
    const result = make(store.document);
    if (result.ids.length === 0) {
      notify(nothing);
      return;
    }
    store.change(() => result.document);
    notify(message(result), result.citation ?? citation);
  };
}

function LayoutMenu({ choice }: { choice: ProductChoice }) {
  const { catalog, setTool } = useStudio();
  const { document } = useStudioState();
  const here = useRoom();
  const apply = useApply();
  const { units } = document.view;
  const option = chosenVersion(catalog, choice)?.option;
  if (!option || !FORMS[option.form].inGroups) return null;
  const { room } = document;
  const home = hasPlan(room);
  const art = document.elements.filter((element) => element.kind === "art" && element.wall && roomOf(room, element).id === here.id);
  const walls = here.faces.filter(({ length }) => !home || length > SHORT_WALL);
  const run = (close: () => void, action: () => void) => () => {
    action();
    setTool({ kind: "select" });
    close();
  };
  return (
    <Menu
      label="Lay out a group"
      align="left"
      button={
        <>
          <Icon name="wand" size={16} />
          <span>Lay out a group</span>
          <Icon name="down" size={12} />
        </>
      }
    >
      {(close) => (
        <>
          {home ? <p className="st-menu-note">In {here.name}</p> : null}
          {walls.map(({ id }) => {
            const wall = inSentence(surfacePart(room, id));
            return (
              <MenuItem
                key={id}
                icon="linear"
                label={`Wash the ${wall}`}
                onClick={run(close, () =>
                  apply(
                    (doc) => washWall(doc, catalog, choice, id),
                    ({ ids, how }) => `${ids.length} ${ids.length === 1 ? "light" : "lights"}, ${how}`,
                    "There is no room for a row there",
                  ),
                )}
              />
            );
          })}
          <MenuItem
            icon="target"
            label={art.length < 2 ? "Light the art" : `Light all ${art.length} pieces of art`}
            detail={canLightArt(catalog, choice) ? undefined : "This light can't tilt"}
            disabled={art.length === 0 || !canLightArt(catalog, choice)}
            onClick={run(close, () =>
              apply((doc) => lightArt(doc, catalog, choice, art), ({ ids, how }) => `${ids.length} ${ids.length === 1 ? "light" : "lights"} ${how}`, "There is no art on the walls", ART_AIMING_DEG.citation),
            )}
          />
          <MenuItem
            icon="plan"
            label="Fill the ceiling evenly"
            onClick={run(close, () =>
              apply(
                (doc) => fillCeiling(doc, catalog, choice, home ? here : undefined),
                ({ how, widest }) => `${how}. With this beam, up to ${formatAbout(widest, units, true)} apart stays even`,
                "The ceiling has no free spot for another light",
                SPACING_CRITERION.citation,
              ),
            )}
          />
        </>
      )}
    </Menu>
  );
}

/** Millwork edges that still have no light, grouped by what they belong to. */
function FitMenu({ choice }: { choice: ProductChoice }) {
  const { catalog, setTool } = useStudio();
  const { document } = useStudioState();
  const { slots } = useGeometry();
  const apply = useApply();
  const { units } = document.view;
  const here = useRoom();
  const home = hasPlan(document.room);
  const used = new Set(document.runs.map((run) => run.slotId));
  const groups = new Map<string, typeof slots>();
  for (const slot of slots) {
    if (used.has(slot.id) || (home && roomOf(document.room, document.elements.find(({ id }) => id === slot.ownerId) ?? slot).id !== here.id)) continue;
    groups.set(slot.ownerId, [...(groups.get(slot.ownerId) ?? []), slot]);
  }
  const nameOf = (ownerId: string) => document.elements.find((element) => element.id === ownerId)?.name ?? "Ceiling cove";
  const length = (slot: (typeof slots)[number]) => Math.hypot(slot.end[0] - slot.start[0], slot.end[1] - slot.start[1], slot.end[2] - slot.start[2]);
  return (
    <Menu
      label="Fit to millwork"
      align="left"
      button={
        <>
          <Icon name="linear" size={16} />
          <span>Fit to millwork</span>
          <Icon name="down" size={12} />
        </>
      }
    >
      {(close) => (
        <>
          {home ? <p className="st-menu-note">In {here.name}</p> : null}
          {groups.size === 0 ? <p className="st-menu-note">Every edge has a light. Add a cove, shelves or cabinets for more.</p> : null}
          {[...groups].map(([ownerId, free]) => (
            <MenuItem
              key={ownerId}
              label={nameOf(ownerId)}
              detail={`${free.length} ${free.length === 1 ? "edge" : "edges"}, ${formatLength(free.reduce((sum, slot) => sum + length(slot), 0), units)}`}
              onClick={() => {
                apply((doc) => fitSlots(doc, catalog, choice, free), ({ ids }) => `${ids.length} ${ids.length === 1 ? "run" : "runs"} fitted to ${inSentence(nameOf(ownerId))}`, "Those edges already have lights");
                setTool({ kind: "select" });
                close();
              }}
            />
          ))}
        </>
      )}
    </Menu>
  );
}
