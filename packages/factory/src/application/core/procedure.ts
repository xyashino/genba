import type { Supervisor } from '../services/cells/supervisor.ts';
import type { AuthPort, Principal } from '../ports/auth.port.ts';
import type { EventBus } from '../ports/event-bus.port.ts';
import type { FactoryContext } from './context.ts';
import { Forbidden, Unauthorized } from './error-handling.ts';

export type ProcedureOutput = { code: number };

export interface ProcedureSchema<TIn, TOut extends ProcedureOutput> {
  parseInput(input: unknown): Promise<TIn> | TIn;
  parseOutput(output: TOut): Promise<TOut> | TOut;
}

export type AnyProcedureSchema = ProcedureSchema<unknown, ProcedureOutput>;

export type InferProcedureInput<TSchema> = TSchema extends {
  parseInput: (input: unknown) => infer R;
}
  ? Awaited<R>
  : never;

export type InferProcedureOutput<TSchema> = TSchema extends {
  parseOutput: (output: infer O) => unknown;
}
  ? O
  : never;

export type TransportContext = FactoryContext & {
  auth: AuthPort;
  supervisor: Supervisor;
  events: EventBus;
  repoRoot: string;
  shutdown: () => void;
  bearer: string | null;
  signal: AbortSignal;
};

export type Access = Principal['kind'];

export type AuthenticatedContext<A extends Access> = TransportContext & {
  principal: Extract<Principal, { kind: A }>;
};

export interface Procedure<TSchema extends AnyProcedureSchema> {
  readonly access: Access;
  readonly schema: TSchema;
  execute: (
    rawInput: unknown,
    transport: TransportContext,
  ) => Promise<InferProcedureOutput<TSchema>>;
}

const createProcedureFactory = <
  TSchema extends AnyProcedureSchema,
  TCtx extends TransportContext = TransportContext,
>({
  access,
  schema,
  resolveContext,
}: {
  access: Access;
  schema: TSchema;
  resolveContext: (transport: TransportContext) => Promise<TCtx> | TCtx;
}) => {
  type TIn = InferProcedureInput<TSchema>;
  type TOut = InferProcedureOutput<TSchema>;
  return ({
    handler,
  }: {
    handler: (input: TIn, ctx: TCtx) => Promise<TOut> | TOut;
  }): Procedure<TSchema> => ({
    access,
    schema,
    execute: async (rawInput, transport) => {
      const ctx = await resolveContext(transport);
      const input = (await schema.parseInput(rawInput)) as TIn;
      const result = await handler(input, ctx);
      return (await schema.parseOutput(result)) as TOut;
    },
  });
};

export const authenticate = (ctx: TransportContext): Principal => {
  const principal = ctx.bearer === null ? null : ctx.auth.verify(ctx.bearer);
  if (principal === null) throw new Unauthorized('bad bearer token');
  return principal;
};

export const authorize = <A extends Access>(
  access: A,
  ctx: TransportContext,
): AuthenticatedContext<A> => {
  const principal = authenticate(ctx);
  if (principal.kind !== access) {
    throw new Forbidden(`route is for the ${access}`);
  }
  return {
    ...ctx,
    principal: principal as Extract<Principal, { kind: A }>,
  };
};

export const cliProcedure = <TSchema extends AnyProcedureSchema>({
  schema,
}: {
  schema: TSchema;
}) =>
  createProcedureFactory<TSchema, AuthenticatedContext<'cli'>>({
    access: 'cli',
    schema,
    resolveContext: (transport) => authorize('cli', transport),
  });

export const cellProcedure = <TSchema extends AnyProcedureSchema>({
  schema,
}: {
  schema: TSchema;
}) =>
  createProcedureFactory<TSchema, AuthenticatedContext<'cell'>>({
    access: 'cell',
    schema,
    resolveContext: (transport) => authorize('cell', transport),
  });
