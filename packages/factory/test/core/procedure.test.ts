import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import {
  cellProcedure,
  cliProcedure,
  type ProcedureSchema,
  type TransportContext,
} from '../../src/application/core/procedure.ts';
import { withZodSchema } from '../../src/application/core/schema/zod.ts';

const sampleContract = {
  in: {
    query: z.object({ filter: z.string().optional() }),
  },
  out: {
    200: z.object({ code: z.literal(200), items: z.array(z.string()) }),
  },
};

const customSchema: ProcedureSchema<
  { name: string },
  { code: 200; greeting: string }
> = {
  parseInput: (raw) => {
    const record = raw as { name?: unknown };
    return { name: String(record.name ?? 'world') };
  },
  parseOutput: (output) => output,
};

const cliTransport = (bearer: string | null): TransportContext => {
  const partial: Partial<TransportContext> = {
    bearer,
    auth: {
      verify: (token: string) =>
        token === 'cli-token' ? { kind: 'cli' } : null,
    },
  };
  return partial as TransportContext;
};

describe('procedure schema engine', () => {
  it('enforces contract output status and shape at compile time', () => {
    const valid = cliProcedure({ schema: withZodSchema(sampleContract) })({
      handler: ({ query }) => ({
        code: 200 as const,
        items: query.filter ? [query.filter] : [],
      }),
    });

    expectTypeOf(valid.execute).returns.resolves.toEqualTypeOf<{
      code: 200;
      items: string[];
    }>();

    cliProcedure({ schema: withZodSchema(sampleContract) })({
      // @ts-expect-error undeclared status code 201
      handler: () => ({ code: 201 as const, items: [] }),
    });

    cliProcedure({ schema: withZodSchema(sampleContract) })({
      // @ts-expect-error wrong response shape for 200
      handler: () => ({ code: 200 as const, wrong: true }),
    });

    cellProcedure({ schema: withZodSchema(sampleContract) })({
      // @ts-expect-error undeclared status code 404 on cellProcedure
      handler: () => ({ code: 404 as const }),
    });
  });

  it('executes a procedure with a custom non-Zod ProcedureSchema', async () => {
    const greetProcedure = cliProcedure({ schema: customSchema })({
      handler: (input) => ({
        code: 200 as const,
        greeting: `hello ${input.name}`,
      }),
    });

    expectTypeOf(greetProcedure.execute).returns.resolves.toEqualTypeOf<{
      code: 200;
      greeting: string;
    }>();

    const response = await greetProcedure.execute(
      { name: 'genba' },
      cliTransport('cli-token'),
    );

    expect(response).toEqual({ code: 200, greeting: 'hello genba' });
  });
});
