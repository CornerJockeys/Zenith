export declare const UBISOFT_SESSION_URL = "https://public-ubiservices.ubi.com/v3/profiles/sessions";
export declare const TRACKMANIA_UBISOFT_APP_ID = "86263886-327a-4328-ac69-527f0d20a237";
export interface UbisoftCredentials {
    username: string;
    password: string;
}
export interface NadeoTokenPair {
    accessToken: string;
    refreshToken: string;
}
export interface NadeoUbisoftBootstrapOptions {
    fetchImpl?: typeof fetch;
    userAgent?: string;
    ubisoftSessionUrl?: string;
    authBaseUrl?: string;
    ubisoftAppId?: string;
}
export declare class NadeoUbisoftBootstrapper {
    private readonly fetchImpl;
    private readonly userAgent;
    private readonly ubisoftSessionUrl;
    private readonly authBaseUrl;
    private readonly ubisoftAppId;
    constructor(options?: NadeoUbisoftBootstrapOptions);
    bootstrap(credentials: UbisoftCredentials): Promise<NadeoTokenPair>;
}
