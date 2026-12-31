/**
 * Just enough of a WebAssembly assembler to write the ray kernel in this
 * repository, as readable code instead of a binary file someone has to trust.
 *
 * Every function returns instruction bytes. An instruction's arguments come
 * first, so `add(a, b)` nests like an ordinary expression.
 */
export type Code = number | Code[];

export const I32 = 0x7f;
export const F32 = 0x7d;
export const V128 = 0x7b;
export type ValueType = typeof I32 | typeof F32 | typeof V128;

const flatten = (code: Code, out: number[] = []): number[] => {
  if (typeof code === "number") out.push(code);
  else for (const part of code) flatten(part, out);
  return out;
};

/** Whole numbers in the format's variable length: seven bits to a byte. */
function unsigned(value: number): number[] {
  const bytes: number[] = [];
  let rest = value;
  do {
    const byte = rest & 0x7f;
    rest >>>= 7;
    bytes.push(rest > 0 ? byte | 0x80 : byte);
  } while (rest > 0);
  return bytes;
}

function signed(value: number): number[] {
  const bytes: number[] = [];
  let rest = value | 0;
  for (;;) {
    const byte = rest & 0x7f;
    rest >>= 7;
    // The top bit of the last byte carries the sign.
    if ((rest === 0 && (byte & 0x40) === 0) || (rest === -1 && (byte & 0x40) !== 0)) return [...bytes, byte];
    bytes.push(byte | 0x80);
  }
}

const op =
  (...bytes: number[]) =>
  (...args: Code[]): Code => [...args, bytes];
const simd = (code: number) => op(0xfd, ...unsigned(code));
/** Memory access at a fixed distance from an address. `align` is a power of two. */
const access =
  (bytes: number[], align: number) =>
  (address: Code, offset = 0, ...value: Code[]): Code => [address, ...value, bytes, align, unsigned(offset)];

export const i32 = {
  const: (value: number): Code => [0x41, signed(value)],
  load: access([0x28], 2),
  store: access([0x36], 2),
  eqz: op(0x45),
  eq: op(0x46),
  ltS: op(0x48),
  geS: op(0x4e),
  ctz: op(0x68),
  add: op(0x6a),
  sub: op(0x6b),
  mul: op(0x6c),
  and: op(0x71),
  xor: op(0x73),
  shl: op(0x74),
};

export const f32 = {
  const: (value: number): Code => [0x43, ...new Uint8Array(new Float32Array([value]).buffer)],
  load: access([0x2a], 2),
  store: access([0x38], 2),
  lt: op(0x5d),
  ge: op(0x60),
  add: op(0x92),
  div: op(0x95),
};

/** Four numbers at once. */
export const x4 = {
  load: access([0xfd, 0x00], 4),
  store: access([0xfd, 0x0b], 4),
  splat: simd(0x13),
  splatInt: simd(0x11),
  equalInt: simd(0x37),
  lt: simd(0x43),
  gt: simd(0x44),
  le: simd(0x45),
  ge: simd(0x46),
  and: simd(0x4e),
  anyTrue: simd(0x53),
  /** One bit for each of the four. */
  bits: simd(0xa4),
  add: simd(0xe4),
  sub: simd(0xe5),
  mul: simd(0xe6),
  div: simd(0xe7),
  /** The smaller of two; the first when the second isn't a number. */
  min: simd(0xea),
  max: simd(0xeb),
};

export const select = (yes: Code, no: Code, condition: Code): Code => [yes, no, condition, 0x1b];
/** Repeats while something inside jumps back to it with `br`. */
export const loop = (...body: Code[]): Code => [0x03, 0x40, body, 0x0b];
export const when = (condition: Code, then: Code[], otherwise?: Code[]): Code => [condition, 0x04, 0x40, then, otherwise ? [0x05, otherwise] : [], 0x0b];
/** Leaves `depth` surrounding blocks, or starts a loop again. */
export const br = (depth: number): Code => [0x0c, depth];
export const brIf = (depth: number, condition: Code): Code => [condition, 0x0d, depth];
export const give = (value: Code): Code => [value, 0x0f];
export const unreachable: Code = 0x00;

export type Local = { get: Code; set(value: Code): Code; tee(value: Code): Code };

export class FunctionBuilder {
  private readonly locals: ValueType[] = [];
  private body: Code[] = [];

  constructor(
    readonly name: string,
    readonly params: ValueType[],
    readonly result: ValueType,
  ) {}

  private at(index: number): Local {
    return { get: [0x20, unsigned(index)], set: (value) => [value, 0x21, unsigned(index)], tee: (value) => [value, 0x22, unsigned(index)] };
  }

  param(index: number) {
    return this.at(index);
  }

  local(type: ValueType) {
    this.locals.push(type);
    return this.at(this.params.length + this.locals.length - 1);
  }

  add(...code: Code[]) {
    this.body.push(...code);
  }

  encode(): number[] {
    const locals = this.locals.flatMap((type) => [1, type]);
    const code = [...unsigned(this.locals.length), ...locals, ...flatten(this.body), 0x0b];
    return [...unsigned(code.length), ...code];
  }
}

const section = (id: number, content: number[]) => [id, ...unsigned(content.length), ...content];
const text = (value: string) => [...unsigned(value.length), ...new TextEncoder().encode(value)];

/** A module that uses the memory it is given as `env.memory` and exports its functions by name. */
export function encodeModule(functions: FunctionBuilder[]): Uint8Array<ArrayBuffer> {
  const count = unsigned(functions.length);
  return new Uint8Array([
    ...[0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00],
    ...section(1, [...count, ...functions.flatMap(({ params, result }) => [0x60, ...unsigned(params.length), ...params, 1, result])]),
    ...section(2, [1, ...text("env"), ...text("memory"), 0x02, 0x00, 1]),
    ...section(3, [...count, ...functions.flatMap((_, index) => unsigned(index))]),
    ...section(7, [...count, ...functions.flatMap(({ name }, index) => [...text(name), 0x00, ...unsigned(index)])]),
    ...section(10, [...count, ...functions.flatMap((one) => one.encode())]),
  ]);
}
