import { describe, expect, test } from "bun:test";
import { parseStoryIds } from "@/cli/utilities/story-ids";

describe("parseStoryIds", () => {
  test("splits a comma list", () => {
    expect(parseStoryIds(["39,67,68"])).toEqual({ ids: ["39", "67", "68"] });
  });

  test("keeps a space list", () => {
    expect(parseStoryIds(["39", "67", "68"])).toEqual({ ids: ["39", "67", "68"] });
  });

  test("handles commas and spaces mixed, with stray separators", () => {
    expect(parseStoryIds(["39,67", "68", "70,", ",71"])).toEqual({ ids: ["39", "67", "68", "70", "71"] });
  });

  test("drops repeated IDs, keeping the first position", () => {
    expect(parseStoryIds(["39,67,39", "67"])).toEqual({ ids: ["39", "67"] });
  });

  test("rejects a token that is not a whole positive number, naming it", () => {
    for (const bad of ["39abc", "abc", "-5", "0", "1.5", "0x10"]) {
      expect(parseStoryIds(["12", bad])).toEqual({ error: expect.stringContaining(`"${bad}"`) });
    }
  });

  test("names every invalid token", () => {
    const result = parseStoryIds(["1,x,y"]);
    expect(result).toEqual({ error: expect.stringMatching(/"x".*"y"/) });
  });

  test("accepts any token when IDs aren't numeric on the platform", () => {
    expect(parseStoryIds(["STORY-003,STORY-005"], { numeric: false })).toEqual({ ids: ["STORY-003", "STORY-005"] });
  });
});
