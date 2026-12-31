/** IES files for every product in the room, and file names every computer accepts. */
import type { ResolvedProduct } from "../catalog/resolve";
import { loadedIes } from "../catalog/resolve";
import type { LightPlan } from "../light/assemble";
import type { ProductChoice, StudioDocument } from "../model/types";
import { sampleTable, type DistributionTable } from "../photometry/distribution";
import { candelaAt, writeIes, type IesFile } from "../photometry/ies";

/** Device names Windows still refuses as file names, with or without an extension. */
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\.|$)/i;

export type FileNameOptions = {
  /** Added at the end, and not repeated when the name already has it: ".ies". */
  extension?: string;
  /** Used when nothing of the name survives. */
  fallback?: string;
  /** Plain letters only, for files that older unzip programs must get right. */
  ascii?: boolean;
  /** Longest name before the extension. Windows allows 260 characters for a file with all its folders. */
  maxLength?: number;
};

/** A file name that Windows, macOS and Linux all accept. */
export function safeFileName(name: string, options: FileNameOptions = {}) {
  const { extension = "", fallback = "file", ascii = false, maxLength = 80 } = options;
  let stem = name.normalize("NFC");
  if (extension && stem.toLowerCase().endsWith(extension.toLowerCase())) stem = stem.slice(0, -extension.length);
  if (ascii) stem = stem.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x20-\x7e]+/g, "-");
  stem = stem
    // Windows forbids these; a slash or colon is a folder break elsewhere.
    .replace(/[<>:"/\\|?*]+/g, "-")
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]+/g, "")
    .replace(/\s+/g, " ")
    // A leading dot hides the file on a Mac; Windows drops trailing dots and spaces.
    .replace(/^[\s.]+|[\s.]+$/g, "");
  stem = Array.from(stem).slice(0, maxLength).join("").replace(/[\s.]+$/, "");
  if (!/[^-\s]/.test(stem)) stem = fallback;
  if (RESERVED.test(stem)) stem = `${stem.replace(/\./g, "-")} file`;
  return `${stem}${extension}`;
}

/** Keeps names apart even where capitals don't count, as on Windows and most Macs. */
export function uniqueFileNames() {
  const used = new Set<string>();
  return (name: string) => {
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const extension = dot > 0 ? name.slice(dot) : "";
    let candidate = name;
    for (let n = 2; used.has(candidate.toLowerCase()); n += 1) candidate = `${stem} ${n}${extension}`;
    used.add(candidate.toLowerCase());
    return candidate;
  };
}

/** "Generic Downlight" or "Brand Family, 25 degree". */
export function productLabel({ family, option }: Pick<ResolvedProduct, "family" | "option">) {
  const name = family.name.toLowerCase().startsWith(family.brand.toLowerCase()) ? family.name : `${family.brand} ${family.name}`;
  return family.review === "generic" ? name : `${name}, ${option.label}`;
}

/** Product names run long, and the lumens at the end have to stay readable. */
const IES_NAME = 100;
/** Longest line IES readers have to accept is 256 characters. */
const IES_NOTE = 230;

/** Signs that file names or IES files can't hold, in words. */
const inWords = (text: string) => text.replace(/\u00b0/g, " deg").replace(/(\d)"/g, "$1 in").replace(/\/ft\b/g, " per ft");

/** Fits text into `limit` characters: remarks in brackets go first, then whole words at the end. */
function shorten(text: string, limit: number) {
  if (text.length <= limit) return text;
  const plain = text.replace(/ ?\([^()]*\)/g, "");
  return plain.length <= limit ? plain : plain.slice(0, limit + 1).replace(/[\s,]+\S*$/, "");
}

/** "Ketra D3, 25 deg low glare, 13 W, 1046 lm" */
function iesName({ family, beamDeg }: ResolvedProduct, label: string, lumens: number, linear: boolean) {
  // Real products have the beam in their label already.
  const beam = family.review === "generic" && beamDeg ? `${Math.round(beamDeg)} deg, ` : "";
  const end = `${beam}${Math.round(lumens)} lm${linear ? " per m" : ""}`;
  return `${shorten(label, IES_NAME - end.length - 2)}, ${end}`;
}

export type IesExport = {
  file: string;
  text: string;
  /** Lumens other programs find in the file. */
  lumens: number;
  /** Degrees from the file's 0 plane to the fixture's front, or to the direction of a run. */
  turnDeg: number;
  /** "loaded" is the user's own file; "written" is drawn from the numbers the app works with. */
  source: "loaded" | "written";
  /** Linear light: the file stands for this many metres. */
  meters?: number;
  tags: string[];
};

export type IesSet = {
  files: IesExport[];
  /** By light: "fixture/<id>" or "run/<id>". */
  byLight: Map<string, IesExport>;
};

const RAD = Math.PI / 180;

/**
 * The factor other programs apply on top of what the app reads, or null when
 * they would misread the file. Blender is the strictest: TILT has to be in
 * capitals, counts have to be whole numbers without a point, and planes have to
 * start at 0. It also still multiplies by the field after the ballast factor,
 * which has been "future use" since 1991.
 */
function outsideFactor(text: string, { horizontalAngles }: IesFile): number | null {
  const last = horizontalAngles[horizontalAngles.length - 1];
  if (horizontalAngles[0] !== 0 || ![0, 90, 180, 360].includes(last)) return null;
  const [, tilt, body] = /[\r\n]TILT=([^\r\n]*)([^]*)$/.exec(text) ?? [];
  if (body === undefined) return null;
  const fields = body.split(/[\s,]+/).filter(Boolean);
  const included = tilt.startsWith("INCLUDE");
  if (!included && /include/i.test(tilt)) return null;
  const cursor = included ? 2 + Number(fields[1]) * 2 : 0;
  const counts = [0, 3, 4, 5, 6].map((i) => fields[cursor + i]);
  if (!counts.every((field) => /^\d+$/.test(field ?? ""))) return null;
  const ballast = Number(fields[cursor + 10]);
  const future = Number(fields[cursor + 11]);
  return ballast > 0 && future > 0 ? future : null;
}

/**
 * Degrees from the file's 0 plane to the direction of the run. The app turns
 * files of linear lights in quarters, because makers don't agree on which side
 * is the length. Null when it also turned the file over, as it does for cove
 * lights that were tested shining up.
 */
function turnAlong(file: IesFile): number | null {
  let best: number | null = null;
  let least = 0.05;
  for (const turn of [0, 90, 180, 270]) {
    let off = 0;
    let total = 0;
    for (let gamma = 5; gamma < 180; gamma += 10) {
      for (let c = 0; c < 360; c += 30) {
        const inFile = candelaAt(file, gamma, c + turn);
        off += Math.abs(inFile - file.lumens * sampleTable(file.tableAlong, gamma * RAD, c * RAD));
        total += inFile;
      }
    }
    if (off < least * total) {
      least = off / total;
      best = turn;
    }
  }
  return best;
}

/** One IES file per product and output in the room, ready for Blender, DIALux or AGi32. */
export function exportIesFiles(document: Pick<StudioDocument, "ies">, plan: Pick<LightPlan, "fixtures" | "runs">): IesSet {
  const files = new Map<string, IesExport>();
  const byLight = new Map<string, IesExport>();
  const unique = uniqueFileNames();
  const tableIds = new Map<DistributionTable, number>();

  const add = (light: string, tag: string, choice: ProductChoice, product: ResolvedProduct, lumens: number, linear: boolean) => {
    if (!(lumens > 0)) return;
    const loaded = choice.iesId ? document.ies.find((item) => item.id === choice.iesId) : undefined;
    const parsed = loaded ? loadedIes(document.ies, loaded.id) : null;
    if (!tableIds.has(product.table)) tableIds.set(product.table, tableIds.size);
    const label = productLabel(product);
    const key = parsed ? `file|${choice.iesId}|${linear}` : `${tableIds.get(product.table)}|${lumens.toFixed(1)}|${linear}|${label}`;
    let entry = files.get(key);
    if (!entry) {
      const factor = loaded && parsed ? outsideFactor(loaded.text, parsed) : null;
      const turnDeg = parsed && (linear ? turnAlong(parsed) : parsed.frontDeg);
      if (loaded && parsed && factor !== null && turnDeg !== null) {
        entry = {
          file: unique(safeFileName(loaded.name, { extension: ".ies", fallback: "fixture", ascii: true })),
          text: loaded.text,
          lumens: parsed.lumens * factor,
          turnDeg,
          source: "loaded",
          tags: [],
        };
      } else {
        const plain = inWords(label);
        const name = loaded && parsed ? loaded.name : iesName(product, plain, lumens, linear);
        const origin = product.family.review === "generic" ? ["Drawn from typical numbers, not measured"] : product.assumptions;
        const about = [...(linear ? ["Stands for 1 m of light"] : []), ...(parsed ? ["Rewritten from the loaded IES file"] : origin)];
        entry = {
          file: unique(safeFileName(name, { extension: ".ies", fallback: "fixture", ascii: true, maxLength: IES_NAME })),
          text: writeIes(product.table, {
            lumens,
            watts: Number((linear ? product.wattsPerMeter : product.watts).toFixed(2)),
            name: plain,
            note: shorten(about.map((text) => `${text}.`).join(" "), IES_NOTE),
          }),
          lumens,
          turnDeg: 0,
          source: "written",
          tags: [],
        };
      }
      if (linear) entry.meters = 1;
      files.set(key, entry);
    }
    if (tag) entry.tags.push(tag);
    byLight.set(light, entry);
  };

  for (const { fixture, product } of plan.fixtures) add(`fixture/${fixture.id}`, fixture.tag, fixture.product, product, product.lumens, false);
  for (const { run, product } of plan.runs) add(`run/${run.id}`, run.tag, run.product, product, product.lumensPerMeter, true);
  return { files: [...files.values()], byLight };
}
