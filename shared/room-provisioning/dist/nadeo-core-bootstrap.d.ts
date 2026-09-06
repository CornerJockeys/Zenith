export declare const NADEO_CORE_BOOTSTRAP_BASE_URL = "https://prod.trackmania.core.nadeo.online";
export interface NadeoCoreBootstrapOptions {
    fetchImpl?: typeof fetch;
    authBaseUrl?: string;
    userAgent?: string;
    writeCoreRefreshToken?: (refreshToken: string) => void | Promise<void>;
}
export interface NadeoCoreBootstrapResult {
    coreAccessToken: string;
    coreRefreshToken: string;
    liveAccessToken: string;
    liveRefreshToken: string;
}
export declare class NadeoCoreBootstrapper {
    private readonly options;
    private readonly fetchImpl;
    private readonly authBaseUrl;
    private readonly userAgent;
    constructor(options?: NadeoCoreBootstrapOptions);
    bootstrapFromRefreshToken(coreRefreshToken: string): Promise<NadeoCoreBootstrapResult>;
}
