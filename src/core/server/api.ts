export interface Account {
  key: string;
  name: string;
  admin: boolean;
}

export interface SharedDeck {
  id: string;
  name: string;
  ownerName: string | null;
  cards: number;
  version: string;
  parts: number;
  bytes: number;
  updated: number;
  mine: boolean;
  canDelete: boolean;
}

export interface SharedDeckList {
  decks: SharedDeck[];
  usedBytes: number;
  maxBytes: number;
}

export class ServerError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export class KardoServer {
  constructor(
    private readonly baseUrl: string,
    private readonly key = ''
  ) {}

  private async request(method: string, path: string, init: RequestInit = {}): Promise<Response> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        method,
        headers: { ...(this.key ? { Authorization: `Bearer ${this.key}` } : {}), ...init.headers },
      });
    } catch {
      throw new ServerError(0, 'The server could not be reached. Check your connection.');
    }
    if (response.ok) return response;
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new ServerError(response.status, body?.error ?? `The server answered with error ${response.status}.`);
  }

  private async send<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await this.request(method, path, body === undefined ? {} : { body: JSON.stringify(body) });
    return (await response.json()) as T;
  }

  join(code: string, name: string): Promise<Account> {
    return this.send('POST', '/join', { code, name });
  }

  async getAccount(): Promise<Account> {
    return { ...(await this.send<Omit<Account, 'key'>>('GET', '/me')), key: this.key };
  }

  deleteAccount(): Promise<void> {
    return this.send('DELETE', '/me');
  }

  listDecks(): Promise<SharedDeckList> {
    return this.send('GET', '/decks');
  }

  deleteDeck(id: string): Promise<void> {
    return this.send('DELETE', `/decks/${id}`);
  }

  async getPart(deck: Pick<SharedDeck, 'id' | 'version'>, part: number): Promise<Uint8Array> {
    const response = await this.request('GET', `/decks/${deck.id}/${deck.version}/${part}`);
    return new Uint8Array(await response.arrayBuffer());
  }

  startUpload(upload: {
    deck?: string;
    name: string;
    cards: number;
    parts: number;
    bytes: number;
  }): Promise<{ deck: string; version: string }> {
    return this.send('POST', '/uploads', upload);
  }

  async putPart(version: string, part: number, bytes: Uint8Array): Promise<void> {
    await this.request('PUT', `/uploads/${version}/${part}`, { body: bytes as BodyInit });
  }

  publish(version: string): Promise<{ id: string; version: string }> {
    return this.send('POST', `/uploads/${version}`);
  }

  async getProgress(deck: string): Promise<{ bytes: Uint8Array; version: string } | null> {
    const response = await this.request('GET', `/progress/${deck}`);
    if (response.status === 204) return null;
    return { bytes: new Uint8Array(await response.arrayBuffer()), version: response.headers.get('X-Version')! };
  }

  /** Fails with status 412 when another device saved after the given version was read. */
  async putProgress(deck: string, bytes: Uint8Array, version?: string): Promise<void> {
    await this.request('PUT', `/progress/${deck}`, {
      body: bytes as BodyInit,
      headers: version ? { 'X-Version': version } : {},
    });
  }
}
