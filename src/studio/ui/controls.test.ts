import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TEXT_LENGTH } from "../model/schema";
import { feet, inches } from "../model/units";
import { CommitInput, LengthInput, NumberInput } from "./controls";

/** Types into a field: what it says about the text, and the value it passes on. */
function type(field: (onCommit: (value: number) => void) => ReactElement, text: string) {
  const onCommit = vi.fn<(value: number) => void>();
  const { onCommit: commit } = field(onCommit).props as { onCommit(text: string): string | void };
  return { says: commit(text), value: onCommit.mock.calls[0]?.[0] };
}

describe("fields for sizes and numbers", () => {
  const height = (onCommit: (value: number) => void) => LengthInput({ value: feet(9), units: "imperial", min: 2, max: 7, onCommit });
  const lumens = (onCommit: (value: number) => void) => NumberInput({ value: 800, min: 0, max: 20000, onCommit });

  it("pass on what fits", () => {
    expect(type(height, "114").value).toBeCloseTo(inches(114), 6);
    expect(type(height, "10'").says).toBeUndefined();
    expect(type(lumens, "1,200")).toEqual({ says: undefined, value: 1200 });
  });

  it("refuse the rest and say what fits", () => {
    expect(type(height, "40")).toEqual({ says: `Between 6'-6 3/4" and 22'-11 9/16"`, value: undefined });
    expect(type(height, "tall").says).toBe(`Between 6'-6 3/4" and 22'-11 9/16"`);
    expect(type(lumens, "30000")).toEqual({ says: "Between 0 and 20,000", value: undefined });
    expect(type((onCommit) => NumberInput({ value: 100, min: 25, max: 300, suffix: "%", onCommit }), "400").says).toBe("Between 25% and 300%");
  });

  it("still take a value where a small room leaves less than the usual minimum", () => {
    const border = (onCommit: (value: number) => void) => LengthInput({ value: 0.2, units: "metric", min: 0.3, max: 0.2, onCommit });
    expect(type(border, "0.2").value).toBe(0.2);
    expect(type(border, "0.3")).toEqual({ says: "Only 200 mm fits here", value: undefined });
  });
});

describe("text fields", () => {
  it("stop where the text of a saved room is cut", () => {
    expect(renderToStaticMarkup(createElement(CommitInput, { value: "", onCommit: () => {} }))).toContain(`maxLength="${TEXT_LENGTH}"`);
  });
});
