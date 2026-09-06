/**
 * The pieces of the Workers runtime `Table` reaches for and plain vitest has not.
 *
 * `table.ts` is ordinary JavaScript everywhere else — `WebSocketPair`,
 * `READY_STATE_OPEN` and `WebSocketRequestResponsePair` appear inside methods or
 * the constructor rather than at module scope — which is what lets the whole
 * Durable Object be driven here rather than in a workerd pool. What is missing
 * is a socket pair, the `READY_STATE_OPEN` a Cloudflare `WebSocket` carries as a
 * static, a `Response` that will take the 101 a handshake answers with (node's
 * refuses along with every other status below 200), and — since the table
 * hibernates — enough of a `DurableObjectState` to hold tags, attachments, the
 * heartbeat's auto-response and the alarm.
 *
 * The pair is a real pair rather than a stub: what one end sends, the other end
 * hears. That is what lets a test say something to a table that no browser
 * would, and read back what the table said to the browser — which is the whole
 * reason this file exists, because a seat is freed only on close or error and so
 * a browser can never hold an open socket whose seat somebody else has taken.
 *
 * Three things about the state are worth knowing before writing a test against
 * it, and all three are the real runtime's behaviour, measured under
 * `wrangler dev` rather than assumed:
 *
 * - **A closing socket is still listed.** `getWebSockets()` inside
 *   `webSocketClose` still returns the socket that is closing, with a
 *   `readyState` that is no longer open. It is dropped once the handler returns.
 * - **An errored socket is not.** An error is not a close: the runtime keeps the
 *   socket, and here so does this state — which is what lets a test hold a
 *   socket that can still speak after its seat has been handed on.
 * - **An auto-response never reaches the object.** A frame matching the pair's
 *   request is answered by the runtime, `webSocketMessage` is not called, and
 *   the timestamp is recorded against that socket. This state records the reply
 *   in the receiving end's `answered` rather than its `heard`, so that a test
 *   asserting what *the table* said is not reading the runtime's beats back.
 */

import type { Table } from '../../table';

/** The two `readyState` values `table.ts` distinguishes between. */
const READY_STATE_OPEN = 1;
const READY_STATE_CLOSED = 3;

/**
 * One end of a socket pair.
 *
 * `heard` and `closes` are this end's record of what it was told, which is what
 * an assertion is written against; `peer` is the other end, which is how a test
 * reaches the server side of a socket it opened as a browser.
 */
export class FakeSocket {
  readyState: number = READY_STATE_OPEN;
  /** Everything the table said to this end, in order, as it arrived on the wire. */
  readonly heard: string[] = [];
  /** Everything the *runtime* answered this end with: the beats, and nothing else. */
  readonly answered: string[] = [];
  /** Why this end was closed, as `code:reason`, if it has been. */
  readonly closes: string[] = [];
  /** The other end of the pair. Set as the pair is made, never after. */
  peer!: FakeSocket;
  /** What this end was carried across an eviction with, if anything. */
  private attachment: unknown = null;
  /** The state holding this end, once it has been accepted. Only ever the server end. */
  private runtime: FakeState | null = null;
  private readonly listeners = new Map<string, Array<(event: MessageEvent) => void>>();

  addEventListener(type: string, listener: (event: MessageEvent) => void): void {
    const registered = this.listeners.get(type) ?? [];
    registered.push(listener);
    this.listeners.set(type, registered);
  }

  send(data: string): void {
    if (this.readyState !== READY_STATE_OPEN) {
      throw new Error('this socket is closed');
    }
    this.peer.receive(data);
  }

  close(code?: number, reason?: string): void {
    if (this.readyState === READY_STATE_CLOSED) {
      return;
    }
    this.readyState = READY_STATE_CLOSED;
    this.peer.hangUp(code, reason);
    this.ended();
  }

  serializeAttachment(value: unknown): void {
    this.attachment = value;
  }

  deserializeAttachment(): unknown {
    return this.attachment;
  }

  /**
   * Break this end the way a connection breaks: an error and no close.
   *
   * The table frees a seat on either, so this is how a test arranges the one
   * arrangement a browser cannot — a socket still able to speak whose seat has
   * been handed to somebody else. The runtime goes on listing an errored socket,
   * so this one does too.
   */
  fail(): void {
    this.runtime?.failed(this);
  }

  /** Called by the state as it accepts this end. */
  acceptedBy(runtime: FakeState): void {
    this.runtime = runtime;
  }

  /** The runtime's own answer to a beat, kept apart from what the table said. */
  answer(data: string): void {
    this.peer.answered.push(data);
  }

  private receive(data: string): void {
    // An accepted end is the object's; the runtime decides what happens to what
    // arrives on it, and only some of it reaches the object at all.
    if (this.runtime !== null) {
      this.runtime.deliver(this, data);
      return;
    }
    this.heard.push(data);
    this.emit('message', { data } as unknown as MessageEvent);
  }

  private hangUp(code?: number, reason?: string): void {
    this.closes.push(`${code ?? ''}:${reason ?? ''}`);
    if (this.readyState === READY_STATE_CLOSED) {
      return;
    }
    this.readyState = READY_STATE_CLOSED;
    this.emit('close', {} as MessageEvent);
    this.ended(code, reason);
  }

  private ended(code?: number, reason?: string): void {
    this.runtime?.closed(this, code, reason);
  }

  private emit(type: string, event: MessageEvent): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

/** Only what a table's answers carry: a status, and sometimes a socket. */
export class FakeResponse {
  readonly status: number;
  readonly webSocket: FakeSocket | null;

  constructor(_body: unknown, init?: { status?: number; webSocket?: FakeSocket }) {
    this.status = init?.status ?? 200;
    this.webSocket = init?.webSocket ?? null;
  }
}

/** The pair a table hands its runtime so the heartbeat is answered without it. */
export class FakeRequestResponsePair {
  constructor(
    readonly request: string,
    readonly response: string,
  ) {}
}

/**
 * The part of a `DurableObjectState` a hibernating table uses.
 *
 * It holds what an evicted object would have to leave behind — which socket
 * holds which paddle, what each was seated with, when the runtime last answered
 * a beat for it, and the alarm — and it calls the object back the way the
 * runtime does, through `webSocketMessage`, `webSocketClose`, `webSocketError`
 * and `alarm`.
 *
 * The alarm is a `setTimeout` under whatever clock the test is running, so a
 * suite that fakes timers advances to a deadline exactly as it did when the
 * deadline was a timer inside the table.
 */
export class FakeState {
  private table: Table | null = null;
  private readonly tags = new Map<FakeSocket, string[]>();
  private pair: FakeRequestResponsePair | null = null;
  private readonly answeredAt = new Map<FakeSocket, Date>();
  private alarmAt: number | null = null;
  private alarmTimer: ReturnType<typeof setTimeout> | null = null;

  /** Which object this state belongs to. The runtime knows; a fake has to be told. */
  own(table: Table): void {
    this.table = table;
  }

  acceptWebSocket(socket: FakeSocket, tags: string[] = []): void {
    this.tags.set(socket, [...tags]);
    socket.acceptedBy(this);
  }

  getWebSockets(tag?: string): FakeSocket[] {
    const all = [...this.tags.keys()];
    return tag === undefined ? all : all.filter((socket) => this.getTags(socket).includes(tag));
  }

  getTags(socket: FakeSocket): string[] {
    return this.tags.get(socket) ?? [];
  }

  setWebSocketAutoResponse(pair?: FakeRequestResponsePair): void {
    this.pair = pair ?? null;
  }

  getWebSocketAutoResponse(): FakeRequestResponsePair | null {
    return this.pair;
  }

  getWebSocketAutoResponseTimestamp(socket: FakeSocket): Date | null {
    return this.answeredAt.get(socket) ?? null;
  }

  /**
   * Storage, of which a table uses the alarm and nothing else.
   *
   * A field rather than a getter so `this` is the state itself: the table hands
   * these promises to `waitUntil` without awaiting them, and a bound arrow is
   * what makes that safe to do.
   */
  readonly storage = {
    setAlarm: async (at: number): Promise<void> => {
      this.armAlarm(at);
    },
    deleteAlarm: async (): Promise<void> => {
      this.armAlarm(null);
    },
    getAlarm: async (): Promise<number | null> => this.alarmAt,
  };

  /** The table does not await its alarm writes; nothing here has to either. */
  waitUntil(promise: Promise<unknown>): void {
    void promise;
  }

  /** What arrived on an accepted socket: a beat the runtime answers, or a message. */
  deliver(socket: FakeSocket, data: string): void {
    if (this.pair !== null && data === this.pair.request) {
      this.answeredAt.set(socket, new Date());
      socket.answer(this.pair.response);
      return;
    }
    this.table?.webSocketMessage(socket as unknown as WebSocket, data);
  }

  /** A socket that has closed: the object hears about it, and then it is gone. */
  closed(socket: FakeSocket, code?: number, reason?: string): void {
    if (!this.tags.has(socket)) {
      return;
    }
    this.table?.webSocketClose(socket as unknown as WebSocket, code ?? 1005, reason ?? '', true);
    this.tags.delete(socket);
    this.answeredAt.delete(socket);
  }

  /** A socket that has broken: the object hears about it, and it stays listed. */
  failed(socket: FakeSocket): void {
    if (!this.tags.has(socket)) {
      return;
    }
    this.table?.webSocketError(socket as unknown as WebSocket, new Error('the connection broke'));
  }

  private armAlarm(at: number | null): void {
    if (this.alarmTimer !== null) {
      clearTimeout(this.alarmTimer);
      this.alarmTimer = null;
    }
    this.alarmAt = at;
    if (at === null) {
      return;
    }
    this.alarmTimer = setTimeout(() => {
      this.alarmTimer = null;
      this.alarmAt = null;
      this.table?.alarm();
    }, Math.max(0, at - Date.now()));
  }
}

/** The state the runtime installed last, so `openSocket` can point it at a table. */
let installed: FakeState | null = null;

/** Put the globals in place, and hand back the state and the way out again. */
export function installWorkersRuntime(): { restore: () => void; state: DurableObjectState } {
  const globals = globalThis as unknown as Record<string, unknown>;
  const before = {
    WebSocket: globals['WebSocket'],
    WebSocketPair: globals['WebSocketPair'],
    WebSocketRequestResponsePair: globals['WebSocketRequestResponsePair'],
    Response: globals['Response'],
  };

  globals['WebSocket'] = { READY_STATE_OPEN, READY_STATE_CLOSED };
  globals['WebSocketPair'] = function pair(): { 0: FakeSocket; 1: FakeSocket } {
    const client = new FakeSocket();
    const server = new FakeSocket();
    client.peer = server;
    server.peer = client;
    return { 0: client, 1: server };
  };
  globals['WebSocketRequestResponsePair'] = FakeRequestResponsePair;
  globals['Response'] = FakeResponse;

  const state = new FakeState();
  installed = state;

  return {
    restore: () => {
      installed = null;
      globals['WebSocket'] = before.WebSocket;
      globals['WebSocketPair'] = before.WebSocketPair;
      globals['WebSocketRequestResponsePair'] = before.WebSocketRequestResponsePair;
      globals['Response'] = before.Response;
    },
    state: state as unknown as DurableObjectState,
  };
}

/**
 * Sit down at `table` the way a browser does, and keep the browser's end.
 *
 * The table hands the client end back on the response, exactly as it does to a
 * real handshake; the server end is `.peer` away for a test that needs to break
 * a connection rather than close it. The state is pointed at the table here,
 * because the runtime calls an object back and a fake has to be told which one.
 */
export function openSocket(table: Table): FakeSocket {
  installed?.own(table);
  const request = new Request('https://pong-table.example/table/johnny', {
    headers: { Upgrade: 'websocket' },
  });
  const answer = table.fetch(request) as unknown as FakeResponse;
  if (answer.webSocket === null) {
    throw new Error(`the table answered ${answer.status} rather than with a socket`);
  }
  return answer.webSocket;
}

/**
 * Point the runtime at a different object over the same state.
 *
 * What an eviction leaves behind: the sockets, their tags, their attachments and
 * the auto-response timestamps are the runtime's and outlive any one instance,
 * and the next event is delivered to whatever object is there when it arrives.
 * A test that constructs a second `Table` over the same state and calls this has
 * hibernated the first one.
 */
export function runtimeOwns(table: Table): void {
  installed?.own(table);
}

/** What this end has been told, parsed, so an assertion can read it. */
export function messages(socket: FakeSocket): Array<Record<string, unknown>> {
  return socket.heard.map((raw) => JSON.parse(raw) as Record<string, unknown>);
}
