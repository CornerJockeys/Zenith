import { type NadeoAccessTokenProvider } from "./nadeo-access-token-provider.js";
export declare const NADEO_LIVE_SERVICES_BASE_URL = "https://live-services.trackmania.nadeo.live";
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
    settings: Array<{
        key: string;
        value: string;
        type: "boolean" | "integer" | "text";
    }>;
    maps: string[];
    scalable: 0 | 1;
    password: 0 | 1;
}
export type NadeoRoomEditPayload = NadeoRoomCreatePayload;
export declare class NadeoLiveServicesClient {
    private readonly options;
    private readonly baseUrl;
    private readonly fetchImpl;
    private readonly userAgent;
    private readonly accessTokenProvider;
    constructor(options: NadeoLiveServicesClientOptions);
    listMyClubs(): Promise<NadeoClubSummary[]>;
    getClub(clubId: number): Promise<NadeoClubSummary>;
    listClubActivities(clubId: number): Promise<NadeoClubActivitiesResponse>;
    createClubRoom(clubId: number, payload: NadeoRoomCreatePayload): Promise<NadeoCreatedRoom>;
    editClubRoom(clubId: number, apiRoomId: number, payload: NadeoRoomEditPayload): Promise<unknown>;
    getClubRoom<T = unknown>(clubId: number, apiRoomId: number): Promise<T>;
    joinClubRoom(clubId: number, apiRoomId: number): Promise<NadeoJoinResponse>;
    deactivateClubRoom(clubId: number, apiRoomId: number): Promise<unknown>;
    getRoomPassword(clubId: number, apiRoomId: number): Promise<string | undefined>;
    private requestJson;
    private assertClubId;
    private assertRoomId;
}
