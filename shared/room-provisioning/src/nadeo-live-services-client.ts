import {
  StaticNadeoAccessTokenProvider,
  type NadeoAccessTokenProvider,
} from "./nadeo-access-token-provider.js";

export const NADEO_LIVE_SERVICES_BASE_URL = "https://live-services.trackmania.nadeo.live";

export interface NadeoClubSummary {
  id: number;
  name: string;
  tag?: string;
  state?: string;
}

export interface NadeoClubActivity {
  id: number;
  name: string;
  activityType: string;
  activityId: number;
  targetActivityId?: number;
  public?: boolean;
  active?: boolean;
  clubId: number;
}

export interface NadeoClubActivitiesResponse {
  activityList: NadeoClubActivity[];
  itemCount?: number;
  maxPage?: number;
}

export interface NadeoLiveServicesClientOptions {
  accessToken?: string;
  accessTokenProvider?: NadeoAccessTokenProvider;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  userAgent?: string;
}

export interface NadeoCreatedRoom {
  id: number;
  roomId: number;
  activityId: number;
  name: string;
  nadeo: boolean;
  password?: boolean;
}

export interface NadeoJoinResponse {
  joinLink?: string;
  starting?: boolean;
}

export interface NadeoRoomCreatePayload {
  name: string;
  region: string;
  maxPlayersPerServer: number;
  script: string;
  settings: Array<{ key: string; value: string; type: "boolean" | "integer" | "text" }>;
  maps: string[];
  scalable: 0 | 1;
  password: 0 | 1;
}

export type NadeoRoomEditPayload = NadeoRoomCreatePayload;

export class NadeoLiveServicesClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly userAgent: string;
  private readonly accessTokenProvider: NadeoAccessTokenProvider;

  constructor(private readonly options: NadeoLiveServicesClientOptions) {
    const staticToken = options.accessToken?.trim();
    if (staticToken && options.accessTokenProvider) {
      throw new Error("Provide either accessToken or accessTokenProvider, not both");
    }
    if (!staticToken && !options.accessTokenProvider) {
      throw new Error("A NadeoLiveServices access token or access token provider is required");
    }

    this.accessTokenProvider = options.accessTokenProvider
      ?? new StaticNadeoAccessTokenProvider(staticToken as string);
    this.baseUrl = (options.baseUrl ?? NADEO_LIVE_SERVICES_BASE_URL).replace(/\/$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.userAgent = options.userAgent ?? "tm-league-setup/room-provisioning";
  }

  async listMyClubs(): Promise<NadeoClubSummary[]> {
    const result = await this.requestJson<{ clubList?: NadeoClubSummary[] } | NadeoClubSummary[]>(
      "/api/token/club/mine?length=100&offset=0",
      "GET",
    );
    return Array.isArray(result) ? result : result.clubList ?? [];
  }

  getClub(clubId: number): Promise<NadeoClubSummary> {
    this.assertClubId(clubId);
    return this.requestJson(`/api/token/club/${clubId}`, "GET");
  }

  listClubActivities(clubId: number): Promise<NadeoClubActivitiesResponse> {
    this.assertClubId(clubId);
    return this.requestJson(`/api/token/club/${clubId}/activity?length=100&offset=0`, "GET");
  }

  createClubRoom(clubId: number, payload: NadeoRoomCreatePayload): Promise<NadeoCreatedRoom> {
    this.assertClubId(clubId);
    return this.requestJson(`/api/token/club/${clubId}/room/create`, "POST", payload);
  }

  editClubRoom(clubId: number, apiRoomId: number, payload: NadeoRoomEditPayload): Promise<unknown> {
    this.assertClubId(clubId);
    this.assertRoomId(apiRoomId);
    return this.requestJson(`/api/token/club/${clubId}/room/${apiRoomId}/edit`, "POST", payload);
  }

  getClubRoom<T = unknown>(clubId: number, apiRoomId: number): Promise<T> {
    this.assertClubId(clubId);
    this.assertRoomId(apiRoomId);
    return this.requestJson<T>(`/api/token/club/${clubId}/room/${apiRoomId}`, "GET");
  }

  joinClubRoom(clubId: number, apiRoomId: number): Promise<NadeoJoinResponse> {
    this.assertClubId(clubId);
    this.assertRoomId(apiRoomId);
    return this.requestJson(`/api/token/club/${clubId}/room/${apiRoomId}/join`, "POST", {});
  }

  deactivateClubRoom(clubId: number, apiRoomId: number): Promise<unknown> {
    this.assertClubId(clubId);
    this.assertRoomId(apiRoomId);
    return this.requestJson(`/api/token/club/${clubId}/activity/${apiRoomId}/edit`, "POST", { active: false });
  }

  async getRoomPassword(clubId: number, apiRoomId: number): Promise<string | undefined> {
    this.assertClubId(clubId);
    this.assertRoomId(apiRoomId);
    const result = await this.requestJson<{ password?: string }>(
      `/api/token/club/${clubId}/room/${apiRoomId}/get-password`,
      "GET",
    );
    return result.password || undefined;
  }

  private async requestJson<T>(path: string, method: "GET" | "POST", body?: unknown): Promise<T> {
    const accessToken = await this.accessTokenProvider.getAccessToken();
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `nadeo_v1 t=${accessToken}`,
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": this.userAgent,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });

    const text = await response.text();
    if (!response.ok) {
      throw new Error(`Nadeo Live Services ${response.status} ${response.statusText}: ${text.slice(0, 500)}`);
    }
    if (!text.trim()) return undefined as T;
    return JSON.parse(text) as T;
  }

  private assertClubId(clubId: number): void {
    if (!Number.isInteger(clubId) || clubId <= 0) throw new Error("clubId must be a positive integer");
  }

  private assertRoomId(roomId: number): void {
    if (!Number.isInteger(roomId) || roomId <= 0) throw new Error("roomId must be a positive integer");
  }
}
