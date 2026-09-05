import { StaticNadeoAccessTokenProvider, } from "./nadeo-access-token-provider.js";
export const NADEO_LIVE_SERVICES_BASE_URL = "https://live-services.trackmania.nadeo.live";
export class NadeoLiveServicesClient {
    options;
    baseUrl;
    fetchImpl;
    userAgent;
    accessTokenProvider;
    constructor(options) {
        this.options = options;
        const staticToken = options.accessToken?.trim();
        if (staticToken && options.accessTokenProvider) {
            throw new Error("Provide either accessToken or accessTokenProvider, not both");
        }
        if (!staticToken && !options.accessTokenProvider) {
            throw new Error("A NadeoLiveServices access token or access token provider is required");
        }
        this.accessTokenProvider = options.accessTokenProvider
            ?? new StaticNadeoAccessTokenProvider(staticToken);
        this.baseUrl = (options.baseUrl ?? NADEO_LIVE_SERVICES_BASE_URL).replace(/\/$/, "");
        this.fetchImpl = options.fetchImpl ?? fetch;
        this.userAgent = options.userAgent ?? "tm-league-setup/room-provisioning";
    }
    async listMyClubs() {
        const result = await this.requestJson("/api/token/club/mine?length=100&offset=0", "GET");
        return Array.isArray(result) ? result : result.clubList ?? [];
    }
    getClub(clubId) {
        this.assertClubId(clubId);
        return this.requestJson(`/api/token/club/${clubId}`, "GET");
    }
    listClubActivities(clubId) {
        this.assertClubId(clubId);
        return this.requestJson(`/api/token/club/${clubId}/activity?length=100&offset=0`, "GET");
    }
    createClubRoom(clubId, payload) {
        this.assertClubId(clubId);
        return this.requestJson(`/api/token/club/${clubId}/room/create`, "POST", payload);
    }
    editClubRoom(clubId, apiRoomId, payload) {
        this.assertClubId(clubId);
        this.assertRoomId(apiRoomId);
        return this.requestJson(`/api/token/club/${clubId}/room/${apiRoomId}/edit`, "POST", payload);
    }
    getClubRoom(clubId, apiRoomId) {
        this.assertClubId(clubId);
        this.assertRoomId(apiRoomId);
        return this.requestJson(`/api/token/club/${clubId}/room/${apiRoomId}`, "GET");
    }
    joinClubRoom(clubId, apiRoomId) {
        this.assertClubId(clubId);
        this.assertRoomId(apiRoomId);
        return this.requestJson(`/api/token/club/${clubId}/room/${apiRoomId}/join`, "POST", {});
    }
    deactivateClubRoom(clubId, apiRoomId) {
        this.assertClubId(clubId);
        this.assertRoomId(apiRoomId);
        return this.requestJson(`/api/token/club/${clubId}/activity/${apiRoomId}/edit`, "POST", { active: false });
    }
    async getRoomPassword(clubId, apiRoomId) {
        this.assertClubId(clubId);
        this.assertRoomId(apiRoomId);
        const result = await this.requestJson(`/api/token/club/${clubId}/room/${apiRoomId}/get-password`, "GET");
        return result.password || undefined;
    }
    async requestJson(path, method, body) {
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
        if (!text.trim())
            return undefined;
        return JSON.parse(text);
    }
    assertClubId(clubId) {
        if (!Number.isInteger(clubId) || clubId <= 0)
            throw new Error("clubId must be a positive integer");
    }
    assertRoomId(roomId) {
        if (!Number.isInteger(roomId) || roomId <= 0)
            throw new Error("roomId must be a positive integer");
    }
}
