import type { TypedResponse, ValidationTargets } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { InferInput } from 'hono/validator';
import type { z, ZodType } from 'zod';
import type {
  Procedure,
  TransportContext,
} from '../../application/core/procedure.ts';
import type { ZodProcedureSchema } from '../../application/core/schema/zod.ts';

type ContractInOf<C> = C extends { in: infer I } ? I : Record<string, never>;

type EdgeInput<In, K extends keyof ValidationTargets> = [In] extends [
  ValidationTargets[K],
]
  ? In
  : InferInput<In, K>;

type HonoInputOf<In> = {
  in: (In extends { params: infer P extends ZodType }
    ? { param: EdgeInput<z.input<P>, 'param'> }
    : Record<string, never>) &
    (In extends { query: infer Q extends ZodType }
      ? { query: EdgeInput<z.input<Q>, 'query'> }
      : Record<string, never>) &
    (In extends { body: infer B extends ZodType }
      ? { json: z.input<B> }
      : Record<string, never>);
  out: (In extends { params: infer P extends ZodType }
    ? { param: z.output<P> }
    : Record<string, never>) &
    (In extends { query: infer Q extends ZodType }
      ? { query: z.output<Q> }
      : Record<string, never>) &
    (In extends { body: infer B extends ZodType }
      ? { json: z.output<B> }
      : Record<string, never>);
};

export type TransportRequest = {
  bearer: string | null;
  signal: AbortSignal;
};

export type CreateTransport = (request: TransportRequest) => TransportContext;

export type AppEnv = {
  Variables: {
    transport: TransportContext;
  };
};

export type ContractHonoInput<C> = HonoInputOf<ContractInOf<C>>;

export type ProcedureJsonResponse<TOut> = TOut extends {
  code: infer C extends number;
}
  ? TypedResponse<TOut, C & ContentfulStatusCode, 'json'>
  : never;

// Contracts are invariant in their out/in shapes, so only `any` admits every specific contract.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyZodProcedure = Procedure<ZodProcedureSchema<any>>;

export type SchemaOf<P> = P extends Procedure<infer S> ? S : never;

export type ContractOf<P> =
  SchemaOf<P> extends ZodProcedureSchema<infer C> ? C : never;
