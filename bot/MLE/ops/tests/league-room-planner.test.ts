import { describe, expect, it } from "vitest";
import { buildLeagueRoomName, planLeagueRooms } from "../src/core/league-room-planner.js";
import type { LeagueMatchDescriptor, LeagueRoomPlanningPolicy } from "../src/core/league-room-planning.js";

const policy: LeagueRoomPlanningPolicy = {
  provider: "nadeo-club",
  clubId: 51617,
  naming: {
    maxLength: 16,
    separator: " ",
    includeDivision: true,
    includeRound: true,
  },
};

const regularMatch: LeagueMatchDescriptor = {
  matchId: "S3-M9-AL-JETS-SAB",
  leagueId: "MLE",
  stage: "regular",
  roundKey: "M9",
  divisionKey: "AL",
  homeTeamKey: "JETS",
  awayTeamKey: "SAB",
  mapKeys: ["BATTERY", "NIRVANA", "SKRRRT"],
};

describe("league room planner", () => {
  it("builds a deterministic short room name", () => {
    expect(buildLeagueRoomName(regularMatch, policy)).toBe("JETS VS SAB AL M9");
  });

  it("produces a reviewable plan without provisioning anything", () => {
    const result = planLeagueRooms([regularMatch], policy);

    expect(result.errors).toEqual([]);
    expect(result.plans).toEqual([
      expect.objectContaining({
        planId: "MLE:S3-M9-AL-JETS-SAB",
        roomName: "JETS VS SAB AL M9",
        status: "planned",
        provider: "nadeo-club",
        clubId: 51617,
      }),
    ]);
  });

  it("refuses unresolved playoff participants", () => {
    const result = planLeagueRooms([
      {
        ...regularMatch,
        matchId: "S3-PO-SF1",
        stage: "playoffs",
        roundKey: "SF",
        homeTeamKey: "",
        awayTeamKey: "SAB",
      },
    ], policy);

    expect(result.plans).toHaveLength(0);
    expect(result.errors[0]).toContain("both teams must be resolved");
  });

  it("fails review when a generated name exceeds league policy", () => {
    const result = planLeagueRooms([
      {
        ...regularMatch,
        homeTeamKey: "HURRICANES",
        awayTeamKey: "SPECTRES",
      },
    ], policy);

    expect(result.plans).toHaveLength(0);
    expect(result.errors[0]).toContain("generated room name");
  });

  it("rejects duplicate match IDs", () => {
    const result = planLeagueRooms([regularMatch, regularMatch], policy);

    expect(result.plans).toHaveLength(1);
    expect(result.errors).toContain("Duplicate matchId: S3-M9-AL-JETS-SAB");
  });
});
