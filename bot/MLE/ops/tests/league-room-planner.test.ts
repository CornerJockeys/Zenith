import { describe, expect, it } from "vitest";
import { buildLeagueRoomName, planLeagueRooms } from "../src/core/league-room-planner.js";
import type { LeagueMatchDescriptor, LeagueRoomPlanningPolicy } from "../src/core/league-room-planning.js";

const policy: LeagueRoomPlanningPolicy = {
  provider: "nadeo-club",
  clubId: 51617,
  naming: {
    maxLength: 20,
    separator: " ",
    versusToken: "vs",
    includeDivision: true,
    includeRound: true,
    allowedRoundKeys: ["M1", "M2", "M3", "M4", "M5", "M6", "M7", "M8", "USF", "LSF"],
  },
};

const regularMatch: LeagueMatchDescriptor = {
  matchId: "S3-M8-AL-JETS-SAB",
  leagueId: "MLE",
  stage: "regular",
  roundKey: "M8",
  divisionKey: "AL",
  homeTeamKey: "JETS",
  awayTeamKey: "SAB",
  mapKeys: ["BATTERY", "NIRVANA", "SKRRRT"],
};

describe("league room planner", () => {
  it("builds the agreed team-vs-team room name", () => {
    expect(buildLeagueRoomName(regularMatch, policy)).toBe("JETS vs SAB M8 AL");
  });

  it("keeps the longest supported playoff shape within Nadeo's 20-character limit", () => {
    expect(buildLeagueRoomName({
      ...regularMatch,
      stage: "playoffs",
      roundKey: "USF",
      homeTeamKey: "HIVE",
      awayTeamKey: "JETS",
      divisionKey: "ML",
    }, policy)).toBe("HIVE vs JETS USF ML");
    expect(buildLeagueRoomName({
      ...regularMatch,
      stage: "playoffs",
      roundKey: "USF",
      homeTeamKey: "HIVE",
      awayTeamKey: "JETS",
      divisionKey: "ML",
    }, policy).length).toBe(19);
  });

  it("produces a reviewable plan without provisioning anything", () => {
    const result = planLeagueRooms([regularMatch], policy);

    expect(result.errors).toEqual([]);
    expect(result.plans).toEqual([
      expect.objectContaining({
        planId: "MLE:S3-M8-AL-JETS-SAB",
        roomName: "JETS vs SAB M8 AL",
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
        matchId: "S3-PO-USF1",
        stage: "playoffs",
        roundKey: "USF",
        homeTeamKey: "",
        awayTeamKey: "SAB",
      },
    ], policy);

    expect(result.plans).toHaveLength(0);
    expect(result.errors[0]).toContain("both teams must be resolved");
  });

  it("rejects team room codes longer than four characters", () => {
    const result = planLeagueRooms([
      {
        ...regularMatch,
        homeTeamKey: "HURRICANES",
      },
    ], policy);

    expect(result.plans).toHaveLength(0);
    expect(result.errors[0]).toContain("at most 4 characters");
  });

  it("rejects room round labels outside the agreed regular-season and playoff set", () => {
    const result = planLeagueRooms([{ ...regularMatch, roundKey: "M9" }], policy);

    expect(result.plans).toHaveLength(0);
    expect(result.errors[0]).toContain("round M9 is not allowed");
  });

  it("rejects duplicate match IDs", () => {
    const result = planLeagueRooms([regularMatch, regularMatch], policy);

    expect(result.plans).toHaveLength(1);
    expect(result.errors).toContain("Duplicate matchId: S3-M8-AL-JETS-SAB");
  });
});
