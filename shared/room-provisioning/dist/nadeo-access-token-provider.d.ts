export declare const NADEO_CORE_AUTH_BASE_URL = "https://prod.trackmania.core.nadeo.online";
export interface NadeoAccessTokenProvider {
    getAccessToken(): Promise<string>;
}
export interface NadeoRefreshTokenProviderOptions {
    readRefreshToken: () => string | Promise<string>;
    writeRefreshToken?: (refreshToken: string) => void | Promise<void>;
    fetchImpl?: typeof fetch;
    authBaseUrl?: string;
    userAgent?: string;
    now?: () => number;
    refreshSkewMs?: number;
}
export declare class StaticNadeoAccessTokenProvider implements NadeoAccessTokenProvider {
    private readonly accessToken;
    constructor(accessToken: string);
    getAccessToken(): Promise<string>;
}
export declare class NadeoRefreshTokenProvider implements NadeoAccessTokenProvider {
    private readonly options;
    private readonly fetchImpl;
    private readonly authBaseUrl;
    private readonly userAgent;
    private readonly now;
    private readonly refreshSkewMs;
    private cachedAccessToken?;
    private cachedAccessTokenExpiresAt;
    private cachedRefreshToken?;
    private refreshInFlight?;
    constructor(options: NadeoRefreshTokenProviderOptions);
    getAccessToken(): Promise<string>;
    private currentRefreshToken;
    private refreshAccessToken;
}
