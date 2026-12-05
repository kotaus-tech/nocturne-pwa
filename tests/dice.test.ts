import { describe, expect, it, vi } from "vitest";
import { rollFate } from "../src/services/dice";

describe("кубик судьбы", () => {
  it.each([
    [0, "triumph"],
    [0.249999, "triumph"],
    [0.25, "success"],
    [0.499999, "success"],
    [0.5, "twist"],
    [0.749999, "twist"],
    [0.75, "fail"],
    [0.999999, "fail"],
  ])("относит бросок %s к исходу %s", (roll, outcome) => {
    vi.spyOn(Math, "random").mockReturnValue(roll);

    expect(rollFate().outcome).toBe(outcome);
  });
});
