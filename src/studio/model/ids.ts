let counter = 0;

/** Short unique id; the counter keeps ids made in the same millisecond apart. */
export function newId(prefix: string) {
  counter += 1;
  return `${prefix}-${Date.now().toString(36)}${counter.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}
