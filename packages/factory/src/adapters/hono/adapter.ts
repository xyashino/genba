import type { Context, Handler } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { BadRequest } from '../../application/core/error-handling.ts';
import type {
  InferProcedureOutput,
  ProcedureOutput,
} from '../../application/core/procedure.ts';
import type {
  AnyZodProcedure,
  AppEnv,
  ContractHonoInput,
  ContractOf,
  ProcedureJsonResponse,
  SchemaOf,
} from './types.ts';

const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    throw new BadRequest('malformed JSON body');
  }
};

const readJson = async (request: Request): Promise<unknown> => {
  const text = await request.text();
  if (text.length === 0) return undefined;
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    throw new BadRequest('unsupported Content-Type, expected application/json');
  }
  return parseJson(text);
};

function respond<T>(c: Context<AppEnv>, result: T): ProcedureJsonResponse<T>;
function respond(c: Context<AppEnv>, result: ProcedureOutput) {
  return c.json(result, result.code as ContentfulStatusCode);
}

export const honoAdapter = <TProcedure extends AnyZodProcedure>(
  procedure: TProcedure,
) => {
  type I = ContractHonoInput<ContractOf<TProcedure>>;
  type TOut = InferProcedureOutput<SchemaOf<TProcedure>>;

  const declared = procedure.schema.contract.in ?? {};

  const handler: Handler<
    AppEnv,
    string,
    I,
    Promise<ProcedureJsonResponse<TOut>>
  > = async (c) => {
    const result = await procedure.execute(
      {
        params: declared.params ? c.req.param() : {},
        query: declared.query ? c.req.query() : {},
        body: declared.body ? await readJson(c.req.raw) : undefined,
      },
      c.get('transport'),
    );
    return respond<TOut>(c, result);
  };

  return handler;
};
