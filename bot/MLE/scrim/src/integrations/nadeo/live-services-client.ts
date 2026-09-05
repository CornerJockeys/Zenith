export const NADEO_LIVE_SERVICES_BASE_URL = 'https://live-services.trackmania.nadeo.live';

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
  accessToken: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export class NadeoLiveServicesClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: NadeoLiveServicesClientOptions) {
    if (!options.accessToken.trim()) {
      throw new Error('A NadeoLiveServices access token is required');
    }

    this.baseUrl = (options.baseUrl ?? NADEO_LIVE_SERVICES_BASE_URL).replace(/\/$/, '');
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  async listMyClubs(): Promise<NadeoClubSummary[]> {
    const result = await this.getJson<{ clubList?: NadeoClubSummary[] } | NadeoClubSummary[]>(
      '/api/token/club/mine?length=100&offset=0',
    );

    return Array.isArray(result) ? result : result.clubList ?? [];
  }

  async getClub(clubId: number): Promise<NadeoClubSummary> {
    this.assertClubId(clubId);
    return this.getJson<NadeoClubSummary>(`/api/token/club/${clubId}`);
  }

  async listClubActivities(clubId: number): Promise<NadeoClubActivitiesResponse> {
    this.assertClubId(clubId);
    return this.getJson<NadeoClubActivitiesResponse>(
      `/api/token/club/${clubId}/activity?length=100&offset=0`,
    );
  }

  private async getJson<T>(path: string): Promise<T> {
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: 'GET',
      headers: {
        Authorization: `nadeo_v1 t=${this.options.accessToken}`,
        Accept: 'application/json',
        'User-Agent': 'tm-league-setup/mle-scrim-bot',
      },
    });

    const text = await response.text();
    if (!response.ok) {
      throw new Error(
        `Nadeo Live Services ${response.status} ${response.statusText}: ${text.slice(0, 500)}`,
      );
    }

    if (!text.trim()) {
      throw new Error('Nadeo Live Services returned an empty response');
    }

    return JSON.parse(text) as T;
  }

  private assertClubId(clubId: number): void {
    if (!Number.isInteger(clubId) || clubId <= 0) {
      throw new Error('clubId must be a positive integer');
    }
  }
}
