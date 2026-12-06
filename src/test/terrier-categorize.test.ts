import { describe, expect, it } from "vitest";
// @ts-expect-error plain CommonJS desktop module
import { categorize, splitEntries } from "../../desktop/lib/categorize.js";

describe("Füzet categorizer", () => {
  it("reads person, problem and topic from a free line", () => {
    expect(categorize("Kati: nem nyomtat a nyomtató")).toEqual({ kind: "problem", topic: "nyomtató", who: "Kati" });
  });
  it("wifi complaint without a name", () => {
    expect(categorize("lassú a wifi a büfében")).toMatchObject({ kind: "problem", topic: "wifi", who: null });
  });
  it("solved and question", () => {
    expect(categorize("ipconfig renew után megjavult a net").kind).toBe("solved");
    expect(categorize("Hol van a 2. switch?").kind).toBe("question");
  });
  it("splits an office round into one entry per person", () => {
    expect(splitEntries("Kati: nem megy az email\nPisti: lefagy a laptop")).toHaveLength(2);
    expect(splitEntries("Ma 19:00 főpróba\nfigyelj a netre")).toHaveLength(1);
  });
});
