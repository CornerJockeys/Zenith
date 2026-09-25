export interface TicketRecord {
  ticketNumber: number;
  guildId: string;
  openerDiscordId: string;
  tag: string;
  parentChannelId: string;
  threadId: string | null;
  status: 'creating' | 'open' | 'closed' | 'failed';
  createdAt: number;
  openedAt: number | null;
  closedAt: number | null;
  closedByDiscordId: string | null;
  transcriptChannelId: string | null;
  transcriptMessageId: string | null;
  transcriptUrl: string | null;
  failureReason: string | null;
}

interface TicketErrorBody {
  error?: string;
  ticket?: TicketRecord;
}

export class TicketApiError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    public readonly ticket?: TicketRecord,
  ) {
    super(code);
  }
}

export class TicketApi {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly serviceToken: string,
  ) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  private headers(actorDiscordId: string, json = false): Record<string, string> {
    return {
      Authorization: `Bearer ${this.serviceToken}`,
      Accept: 'application/json',
      'X-Discord-Actor-Id': actorDiscordId,
      ...(json ? { 'Content-Type': 'application/json' } : {}),
    };
  }

  private async read(response: Response): Promise<any> {
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    if (!response.ok) {
      const parsed = (body ?? {}) as TicketErrorBody;
      throw new TicketApiError(
        String(parsed.error ?? `http_${response.status}`),
        response.status,
        parsed.ticket,
      );
    }
    return body;
  }

  async create(input: {
    actorDiscordId: string;
    guildId: string;
    openerDiscordId: string;
    tag: string;
    parentChannelId: string;
  }): Promise<TicketRecord> {
    const response = await fetch(`${this.baseUrl}/v1/tickets`, {
      method: 'POST',
      headers: this.headers(input.actorDiscordId, true),
      body: JSON.stringify({
        guildId: input.guildId,
        openerDiscordId: input.openerDiscordId,
        tag: input.tag,
        parentChannelId: input.parentChannelId,
      }),
    });
    const body = await this.read(response);
    return body.ticket as TicketRecord;
  }

  async attachThread(input: {
    actorDiscordId: string;
    ticketNumber: number;
    threadId: string;
  }): Promise<TicketRecord> {
    const response = await fetch(
      `${this.baseUrl}/v1/tickets/${input.ticketNumber}/thread`,
      {
        method: 'PUT',
        headers: this.headers(input.actorDiscordId, true),
        body: JSON.stringify({ threadId: input.threadId }),
      },
    );
    const body = await this.read(response);
    return body.ticket as TicketRecord;
  }

  async fail(input: {
    actorDiscordId: string;
    ticketNumber: number;
    reason: string;
  }): Promise<TicketRecord> {
    const response = await fetch(
      `${this.baseUrl}/v1/tickets/${input.ticketNumber}/fail`,
      {
        method: 'POST',
        headers: this.headers(input.actorDiscordId, true),
        body: JSON.stringify({ reason: input.reason }),
      },
    );
    const body = await this.read(response);
    return body.ticket as TicketRecord;
  }

  async get(actorDiscordId: string, ticketNumber: number): Promise<TicketRecord> {
    const response = await fetch(`${this.baseUrl}/v1/tickets/${ticketNumber}`, {
      headers: this.headers(actorDiscordId),
    });
    const body = await this.read(response);
    return body.ticket as TicketRecord;
  }

  async close(input: {
    actorDiscordId: string;
    ticketNumber: number;
    transcriptChannelId: string;
    transcriptMessageId: string;
    transcriptUrl: string;
  }): Promise<TicketRecord> {
    const response = await fetch(
      `${this.baseUrl}/v1/tickets/${input.ticketNumber}/close`,
      {
        method: 'POST',
        headers: this.headers(input.actorDiscordId, true),
        body: JSON.stringify({
          transcriptChannelId: input.transcriptChannelId,
          transcriptMessageId: input.transcriptMessageId,
          transcriptUrl: input.transcriptUrl,
        }),
      },
    );
    const body = await this.read(response);
    return body.ticket as TicketRecord;
  }
}
