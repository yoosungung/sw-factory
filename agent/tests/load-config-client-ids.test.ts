import { describe, expect, it } from "vitest";
import { normalizeClientIds } from "../shared/load-config";

describe("normalizeClientIds (A14)", () => {
  it("treats omit and empty as legacy all", () => {
    expect(normalizeClientIds(undefined)).toBeUndefined();
    expect(normalizeClientIds(null)).toBeUndefined();
    expect(normalizeClientIds([])).toBeUndefined();
  });

  it("accepts unique UUIDs", () => {
    const a = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    const b = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    expect(normalizeClientIds([a, b, a])).toEqual([a, b]);
  });

  it("rejects non-UUID and non-array", () => {
    expect(() => normalizeClientIds("x")).toThrow(/client_ids/);
    expect(() => normalizeClientIds(["not-a-uuid"])).toThrow(/UUID/);
  });
});
