import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { GENERIC_FAMILIES } from "../catalog/generic";
import { createCatalog } from "../catalog/types";
import { ELEMENTS } from "../scene/elements";
import { FINISHES, finishesFor, getFinish, rowsOf, TEXTURE_DATA } from "../scene/finishes";
import { FURNITURE } from "../scene/furniture";
import { TEMPLATES } from "./templates";

const root = resolve(__dirname, "../../../public/studio");
const catalog = createCatalog(GENERIC_FAMILIES);
const manifest = <T,>(folder: string) => JSON.parse(readFileSync(`${root}/${folder}/manifest.json`, "utf8")) as T;

describe("files the starter rooms need", () => {
  it.each(TEMPLATES.map((item) => [item.id, item] as const))("%s has all its furniture", (_, template) => {
    const wanted = template.build(catalog).elements.flatMap((item) => (item.modelId ? [item.modelId] : []));
    const missing = [...new Set(wanted)].filter((id) => !existsSync(`${root}/models/${id}.glb`));
    expect(missing).toEqual([]);
  });

  it("has a picture for every starter room and everything to furnish it with", () => {
    const wanted = [
      ...TEMPLATES.map(({ id }) => `rooms/${id}.webp`),
      ...ELEMENTS.map(({ kind }) => `thumbs/${kind}.webp`),
      ...FURNITURE.map(({ id }) => `thumbs/${id}.webp`),
    ];
    expect(wanted.filter((file) => !existsSync(`${root}/${file}`))).toEqual([]);
  });

  it("every texture a finish uses is there, with the size and color it was measured at", () => {
    const { textures } = manifest<{ textures: Array<{ id: string; tileMeters: number; meanAlbedo: number[]; fine: object }> }>("textures");
    const folders = readdirSync(`${root}/textures`);
    for (const [id, data] of Object.entries(TEXTURE_DATA)) {
      expect(folders).toContain(id);
      const shipped = textures.find((item) => item.id === id);
      expect(data, id).toMatchObject({ tileMeters: shipped?.tileMeters, mean: shipped?.meanAlbedo, fine: shipped?.fine });
    }
  });

  it("every texture has its sharper picture, as large as the app expects", () => {
    for (const [id, { fine }] of Object.entries(TEXTURE_DATA)) {
      const file = readFileSync(`${root}/textures/${id}/fine.webp`);
      // A plain WebP file has its width and height, 14 bits each, right after its start code.
      expect(file.toString("latin1", 12, 16), id).toBe("VP8 ");
      expect([file.readUInt16LE(26) & 0x3fff, file.readUInt16LE(28) & 0x3fff], id).toEqual([fine.size, fine.size * 2]);
    }
  });

  it("credits every texture with its sources and their authors", () => {
    const { textures } = manifest<{ textures: Array<{ id: string; url: string; alsoFrom?: string[]; authors: string[] }> }>("textures");
    const credits = readFileSync(`${root}/CREDITS.md`, "utf8").split("\n## Models")[0].split("\n");
    expect(textures.map(({ id }) => id).sort()).toEqual(Object.keys(TEXTURE_DATA).sort());
    for (const { id, url, alsoFrom = [], authors } of textures) {
      const row = credits.find((line) => line.startsWith(`| ${id} |`)) ?? "";
      for (const part of [url, ...alsoFrom, ...authors]) expect(row, id).toContain(part);
      expect(authors.length, id).toBeGreaterThan(0);
    }
  });

  it("ships no texture that nothing is made of", () => {
    const used = new Set([...FINISHES.map(({ texture }) => texture), getFinish("towel-white").texture]);
    const folders = readdirSync(`${root}/textures`, { withFileTypes: true }).filter((entry) => entry.isDirectory());
    expect(folders.map(({ name }) => name).filter((name) => !used.has(name))).toEqual([]);
  });

  it("lays floors of loose boards and stones in an order of their own", () => {
    for (const id of ["oak-wide-plank", "dark-oak-plank", "limestone", "travertine-tile"]) expect(rowsOf(id), id).toBeDefined();
    for (const { id, texture } of FINISHES) {
      const rows = rowsOf(id);
      if (!rows) continue;
      expect(rows.tile, id).toBe(TEXTURE_DATA[texture!].tileMeters);
      expect(rows.ends.length, id).toBe(rows.joints.length);
    }
  });

  it("names every finish once in each menu", () => {
    for (const use of ["floor", "wall", "ceiling", "cabinet", "counter", "metal", "fabric", "rug", "art"] as const) {
      const labels = finishesFor(use).map(({ label }) => label);
      expect(new Set(labels).size, use).toBe(labels.length);
    }
  });

  it("offers every piece of furniture that ships, at its real size", () => {
    const { models } = manifest<{ models: Array<{ id: string; mount: string; size: number[]; category: string; authors: string[] }> }>("models");
    // The lamps are left out: a lamp that doesn't light would mislead.
    const pieces = models.filter((item) => item.category !== "lamp");
    expect(FURNITURE.map(({ id, mount, size }) => ({ id, mount, size })).sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      pieces.map(({ id, mount, size }) => ({ id, mount, size })).sort((a, b) => a.id.localeCompare(b.id)),
    );
    for (const item of models) {
      expect(existsSync(`${root}/models/${item.id}.glb`), item.id).toBe(true);
      expect(item.authors.length, item.id).toBeGreaterThan(0);
    }
  });
});
