/**
 * Reads the text of DXF files: pairs of lines, a number that says what follows
 * and then its value. The library in this project leaves out hatches, multilines,
 * attributes and line types of layers and stops at the first mistake, so this
 * reads the pairs itself and goes on where it can.
 */

/** Names of the code pages of older files, as browsers know them. */
const PAGES: Record<string, string> = { "932": "shift_jis", "936": "gbk", "949": "euc-kr", "950": "big5", "874": "windows-874", "1361": "euc-kr", "866": "ibm866", "10000": "macintosh" };

export function codePageOf(name: string) {
  const number = /(\d+)\s*$/.exec(name)?.[1] ?? "";
  return PAGES[number] ?? (/^125[0-8]$/.test(number) ? `windows-${number}` : "windows-1252");
}

function decoder(name: string, fatal = false) {
  try {
    return new TextDecoder(name, { fatal });
  } catch {
    return new TextDecoder("windows-1252");
  }
}

/** Newer files are UTF-8, older ones name their code page, and many are wrong about it: text that is valid UTF-8 is UTF-8. */
export function decodeDxf(bytes: Uint8Array): { text: string; page: string } {
  const start = String.fromCharCode(...bytes.subarray(0, 65536 >> 1));
  const page = codePageOf(/\$DWGCODEPAGE\s+3\s+(\S+)/.exec(start)?.[1] ?? "");
  if (/^(\xff\xfe|\xfe\xff)/.test(start)) return { text: decoder(start[0] === "\xff" ? "utf-16le" : "utf-16be").decode(bytes), page };
  let text: string;
  try {
    text = decoder("utf-8", true).decode(bytes);
  } catch {
    text = decoder(page).decode(bytes);
  }
  return { text: /\n/.test(text.slice(0, 4096)) ? text : text.replace(/\r/g, "\n"), page };
}

/** Steps through the pairs of a file. */
export class Groups {
  code = -1;
  value = "";

  constructor(
    private readonly text: string,
    private at = 0,
  ) {}

  /** False at the end of the file. */
  next(): boolean {
    const { text } = this;
    while (this.at < text.length) {
      const middle = text.indexOf("\n", this.at);
      if (middle < 0) break;
      const code = this.number(this.at, middle);
      if (code === null) {
        // A line break inside a text put the pairs out of step: go on with the next number.
        this.at = middle + 1;
        continue;
      }
      const found = text.indexOf("\n", middle + 1);
      const end = found < 0 ? text.length : found;
      this.code = code;
      this.value = text.slice(middle + 1, text.charCodeAt(end - 1) === 13 ? Math.max(middle + 1, end - 1) : end);
      this.at = end + 1;
      return true;
    }
    this.at = text.length;
    this.code = 0;
    this.value = "EOF";
    return false;
  }

  /** The group code on a line; null when the line is no whole number, so that a file out of step is noticed. */
  private number(from: number, to: number): number | null {
    let value = 0;
    let digits = 0;
    for (let i = from; i < to; i += 1) {
      const c = this.text.charCodeAt(i);
      if (c >= 48 && c <= 57) {
        value = value * 10 + c - 48;
        digits += 1;
      } else if (c !== 32 && c !== 13 && c !== 9 && c !== 0xfeff && !(c === 45 && digits === 0)) return null;
    }
    return digits > 0 && digits < 6 ? value : null;
  }
}

/** One thing in a drawing with all its values, and what belongs to it: the corners of a polyline, the texts of a block. */
export class Entity {
  codes: number[] = [];
  values: string[] = [];
  parts: Entity[] = [];

  constructor(readonly type: string) {}

  text(code: number): string | undefined {
    const at = this.codes.indexOf(code);
    return at < 0 ? undefined : this.values[at];
  }

  name(code: number): string {
    return (this.text(code) ?? "").trim();
  }

  number(code: number, otherwise = 0): number {
    const value = Number.parseFloat(this.text(code) ?? "");
    return Number.isFinite(value) ? value : otherwise;
  }

  has(code: number) {
    return this.codes.includes(code);
  }

  all(code: number): number[] {
    return this.values.filter((_, i) => this.codes[i] === code).map(Number.parseFloat);
  }
}

/** Things of special programs. Some carry a picture of themselves, the others can't be drawn. */
export const OBJECTS = /^(AEC_|AECC_|ACAD_PROXY_ENTITY|ACDB|3DSOLID|BODY|REGION|SURFACE|EXTRUDEDSURFACE|LOFTEDSURFACE|PLANESURFACE|REVOLVEDSURFACE|SWEPTSURFACE|NURBSURFACE|ARC_DIMENSION|ACAD_TABLE)/;

/** Extended data and handles take much room and draw nothing. */
const useless = (code: number, type: string) => code >= 1000 || code === 5 || code === 102 || code === 105 || (code === 310 && !OBJECTS.test(type)) || (code >= 320 && code <= 369) || (code >= 390 && code < 400);

/** Reads entities up to the end of their section or block. `each` gets them one by one, so that a large file doesn't stay in memory. */
export function readEntities(groups: Groups, each: (entity: Entity) => void) {
  let open: Entity | null = null;
  let current: Entity | null = null;
  const close = () => {
    if (open) each(open);
    open = null;
  };
  let closed = false;
  for (let more = true; more; more = groups.next()) {
    const { code, value } = groups;
    if (code !== 0) {
      // From here on newer files repeat the text in another form, with the same codes.
      if (code === 101) closed = true;
      if (current && !closed && !useless(code, current.type)) {
        current.codes.push(code);
        current.values.push(value);
      }
      continue;
    }
    closed = false;
    const type = value.trim().toUpperCase();
    if (type === "ENDSEC" || type === "ENDBLK" || type === "EOF") break;
    if (type === "SEQEND") {
      close();
      current = null;
      continue;
    }
    current = new Entity(type);
    if (open && ((type === "VERTEX" && open.type === "POLYLINE") || (type === "ATTRIB" && open.type === "INSERT"))) {
      open.parts.push(current);
      continue;
    }
    close();
    open = current;
  }
  close();
}

export type Layer = { name: string; hidden: boolean; frozen: boolean; color: number; lineType: string };
export type Block = { name: string; base: [number, number]; entities: Entity[]; elsewhere: boolean };

export type DxfFile = {
  page: string;
  header: Map<string, string>;
  layers: Map<string, Layer>;
  /** Whether a line type has gaps. */
  lineTypes: Map<string, boolean>;
  dimensionStyles: Map<string, Entity>;
  blocks: Map<string, Block>;
  /** What the drawing shows, one after the other. */
  entities(each: (entity: Entity) => void): void;
};

/** Names are the same in capitals and small letters. */
export const keyOf = (name: string) => name.trim().toUpperCase();

function sectionsOf(text: string) {
  const places = new Map<string, number>();
  for (let at = text.indexOf("SECTION"); at >= 0; at = text.indexOf("SECTION", at + 7)) {
    if (!/(^|\n)[\s\ufeff]*0[ \t]*\r?\n[ \t]*$/.test(text.slice(Math.max(0, at - 16), at))) continue;
    const name = /^SECTION[ \t]*\r?\n[ \t]*2[ \t]*\r?\n[ \t]*(\w+)[ \t]*\r?\n/.exec(text.slice(at, at + 80));
    if (name && !places.has(name[1])) places.set(name[1], at + name[0].length);
  }
  return places;
}

export function parseDxf(bytes: Uint8Array): DxfFile | null {
  const { text, page } = decodeDxf(bytes);
  const sections = sectionsOf(text);
  const file: DxfFile = { page, header: new Map(), layers: new Map(), lineTypes: new Map(), dimensionStyles: new Map(), blocks: new Map(), entities: () => {} };
  const enter = (name: string) => (sections.has(name) ? new Groups(text, sections.get(name)) : null);
  if (!sections.has("ENTITIES")) return null;

  const header = enter("HEADER");
  for (let name = ""; header?.next() && !(header.code === 0 && header.value.trim() === "ENDSEC"); ) {
    if (header.code === 9) name = header.value.trim();
    else if (!file.header.has(name)) file.header.set(name, header.value.trim());
  }

  const tables = enter("TABLES");
  if (tables?.next()) {
    readEntities(tables, (record) => {
      const name = record.name(2);
      if (record.type === "LAYER") {
        const color = Math.round(record.number(62, 7));
        file.layers.set(keyOf(name), { name, hidden: color < 0, frozen: (record.number(70) & 1) === 1, color: record.has(420) ? -record.number(420) - 1 : Math.abs(color), lineType: record.name(6) });
      }
      if (record.type === "LTYPE") file.lineTypes.set(keyOf(name), record.all(49).some((length) => length < 0));
      if (record.type === "DIMSTYLE") file.dimensionStyles.set(keyOf(name), record);
    });
  }

  const blocks = enter("BLOCKS");
  let block: Block | null = null;
  let inside = false;
  while (blocks?.next()) {
    const value = blocks.value.trim();
    if (blocks.code === 0) {
      if (value === "ENDSEC") break;
      if (value === "BLOCK") {
        block = { name: "", base: [0, 0], entities: [], elsewhere: false };
        inside = true;
      } else if (value !== "ENDBLK" && block && inside) {
        const { entities } = block;
        readEntities(blocks, (entity) => entities.push(entity));
        inside = false;
        // The last pair read was the end of the block, or of everything.
        if (blocks.value.trim() === "ENDSEC") break;
      }
      continue;
    }
    if (!block || !inside) continue;
    if (blocks.code === 2) {
      block.name = value;
      file.blocks.set(keyOf(value), block);
    }
    if (blocks.code === 10) block.base[0] = Number.parseFloat(value) || 0;
    if (blocks.code === 20) block.base[1] = Number.parseFloat(value) || 0;
    if (blocks.code === 70) block.elsewhere = (Number.parseInt(value, 10) & 4) === 4;
  }

  file.entities = (each) => {
    const groups = enter("ENTITIES");
    if (groups?.next()) readEntities(groups, each);
  };
  return file;
}
