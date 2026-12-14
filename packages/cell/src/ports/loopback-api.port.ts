export type LoopbackApiPort = {
  request(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
  ): Promise<unknown>;
  events(signal: AbortSignal): AsyncIterable<unknown>;
};

export class ApiError extends Error {
  readonly status: number;
  readonly type: string;

  constructor(status: number, type: string, message: string) {
    super(message);
    this.status = status;
    this.type = type;
  }
}

export class ApiUnreachableError extends Error {}
