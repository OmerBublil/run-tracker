import { describe, expect, it } from "vitest";
import { validRaceDate } from "../app.ts";

describe("validRaceDate", () => {
  it("keeps real dates near today and drops half-typed or impossible ones", () => {
    expect(validRaceDate("2027-02-23", "2026-10-18")).toBe("2027-02-23");
    expect(validRaceDate("0002-02-23", "2026-10-18")).toBeNull();
    expect(validRaceDate("2099-01-01", "2026-10-18")).toBeNull();
    expect(validRaceDate("2027-02-31", "2026-10-18")).toBeNull();
    expect(validRaceDate("", "2026-10-18")).toBeNull();
    expect(validRaceDate(null, "2026-10-18")).toBeNull();
  });
});
