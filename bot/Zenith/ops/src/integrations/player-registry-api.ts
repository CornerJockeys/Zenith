export interface PlayerRecord {
  tmid: string;
  tmidNumber: number;
  discordName: string;
  discordId: string;
  tmName: string;
  tmioLink: string;
  accountId: string;
  tmAccountId: string;
  createdAt: number;
  updatedAt: number;
}

export interface BackendHealth {
  status: string;
  service?: string;
  leagueId?: string;
  playerIdentitySchemaVersion?: number;
}

interface ApiErrorBody {
  status?: string;
  error?: string;
  player?: PlayerRecord;
  minimumNextTmidNumber?: number;
}

export class PlayerRegistryApiError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    public readonly player?: PlayerRecord,
    public readonly minimumNextTmidNumber?: number,
  ) {
    super(code);
  }
}

export class PlayerRegistryApi {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly serviceToken: string,
  ) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  private async readResponse(response: Response): Promise<unknown> {
    try {
      return await response.json();
    } catch {
      return null;
    }
  }

  private throwApiError(response: Response, body: unknown): never {
    const parsed = (body ?? {}) as ApiErrorBody;
    throw new PlayerRegistryApiError(
      String(parsed.error ?? `http_${response.status}`),
      response.status,
      parsed.player,
      parsed.minimumNextTmidNumber,
    );
  }

  private mutationHeaders(actorDiscordId: string): Record<string, string> {
    return {
      Authorization: `Bearer ${this.serviceToken}`,
      Accept: 'application/json',
      'X-Discord-Actor-Id': actorDiscordId,
    };
  }

  async health(): Promise<BackendHealth> {
    const response = await fetch(`${this.baseUrl}/v1/health`, {
      headers: { Accept: 'application/json' },
    });
    const body = await this.readResponse(response);
    if (!response.ok) this.throwApiError(response, body);
    return body as BackendHealth;
  }

  async register(input: {
    actorDiscordId: string;
    discordId: string;
    discordName: string;
    tmioLink: string;
    tmidNumber?: number;
  }): Promise<{ created: boolean; player: PlayerRecord }> {
    const response = await fetch(`${this.baseUrl}/v1/players`, {
      method: 'POST',
      headers: {
        ...this.mutationHeaders(input.actorDiscordId),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        discordId: input.discordId,
        discordName: input.discordName,
        tmioLink: input.tmioLink,
        ...(input.tmidNumber == null ? {} : { tmidNumber: input.tmidNumber }),
      }),
    });
    const body = await this.readResponse(response);
    if (!response.ok) this.throwApiError(response, body);
    return body as { created: boolean; player: PlayerRecord };
  }

  async unregister(input: {
    actorDiscordId: string;
    tmid: string;
  }): Promise<{ deleted: boolean; player: PlayerRecord; nextTmidNumber?: number }> {
    const response = await fetch(
      `${this.baseUrl}/v1/players/tmid/${encodeURIComponent(input.tmid)}`,
      {
        method: 'DELETE',
        headers: this.mutationHeaders(input.actorDiscordId),
      },
    );
    const body = await this.readResponse(response);
    if (!response.ok) this.throwApiError(response, body);
    return body as { deleted: boolean; player: PlayerRecord; nextTmidNumber?: number };
  }

  async setNextTmid(input: {
    actorDiscordId: string;
    nextTmidNumber: number;
  }): Promise<{ nextTmidNumber: number }> {
    const response = await fetch(`${this.baseUrl}/v1/players/tmid-sequence`, {
      method: 'PUT',
      headers: {
        ...this.mutationHeaders(input.actorDiscordId),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ nextTmidNumber: input.nextTmidNumber }),
    });
    const body = await this.readResponse(response);
    if (!response.ok) this.throwApiError(response, body);
    return body as { nextTmidNumber: number };
  }

  async getByDiscordId(discordId: string): Promise<PlayerRecord | null> {
    return this.get(`/v1/players/discord/${encodeURIComponent(discordId)}`);
  }

  async getByTmid(tmid: string): Promise<PlayerRecord | null> {
    return this.get(`/v1/players/tmid/${encodeURIComponent(tmid)}`);
  }

  private async get(path: string): Promise<PlayerRecord | null> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${this.serviceToken}`,
      },
    });
    const body = await this.readResponse(response);
    if (response.status === 404) return null;
    if (!response.ok) this.throwApiError(response, body);
    return body as PlayerRecord;
  }
}
