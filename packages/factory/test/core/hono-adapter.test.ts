import { Hono, type TypedResponse } from 'hono';
import { hc, type InferRequestType, type InferResponseType } from 'hono/client';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { honoAdapter } from '../../src/adapters/hono/adapter.ts';
import type { AppEnv } from '../../src/adapters/hono/types.ts';
import type { FactoryApp } from '../../src/app.ts';
import { cliProcedure } from '../../src/application/core/procedure.ts';
import { withZodSchema } from '../../src/application/core/schema/zod.ts';

const itemContract = {
  in: {
    params: z.object({ id: z.string() }),
    query: z.object({ verbose: z.string().optional() }),
    body: z.object({ title: z.string(), count: z.number() }),
  },
  out: {
    200: z.object({
      code: z.literal(200),
      id: z.string(),
      title: z.string(),
    }),
    404: z.object({
      code: z.literal(404),
      error: z.string(),
    }),
  },
};

describe('honoAdapter type inference', () => {
  it('infers param, query, json input and TypedResponse output from procedure contract', () => {
    const updateItem = cliProcedure({ schema: withZodSchema(itemContract) })({
      handler: ({ params, query, body }) =>
        query.verbose === 'true'
          ? { code: 200 as const, id: params.id, title: body.title }
          : { code: 404 as const, error: 'not found' },
    });

    const handler = honoAdapter(updateItem);

    expectTypeOf(handler).returns.resolves.toEqualTypeOf<
      | TypedResponse<{ code: 200; id: string; title: string }, 200, 'json'>
      | TypedResponse<{ code: 404; error: string }, 404, 'json'>
    >();

    const route = new Hono<AppEnv>().post('/items/:id', handler);
    const client = hc<typeof route>('http://localhost');
    type Client = typeof client;
    type Req = InferRequestType<Client['items'][':id']['$post']>;
    type Res200 = InferResponseType<Client['items'][':id']['$post'], 200>;
    type Res404 = InferResponseType<Client['items'][':id']['$post'], 404>;

    expect(route).toBeDefined();
    expect(client).toBeDefined();
    expectTypeOf<Req['param']>().toEqualTypeOf<{ id: string }>();
    expectTypeOf<Req['query']>().toEqualTypeOf<{ verbose?: string }>();
    expectTypeOf<Req['json']>().toEqualTypeOf<{
      title: string;
      count: number;
    }>();
    expectTypeOf<Res200>().toEqualTypeOf<{
      code: 200;
      id: string;
      title: string;
    }>();
    expectTypeOf<Res404>().toEqualTypeOf<{
      code: 404;
      error: string;
    }>();
  });

  it('preserves mounted route types on FactoryApp', () => {
    const client = hc<FactoryApp>('http://localhost');
    type Client = typeof client;
    type HealthRes = InferResponseType<Client['api']['v1']['health']['$get']>;

    expect(client).toBeDefined();
    expectTypeOf<HealthRes>().toExtend<{
      code: 200;
      pid: number;
      repoRoot: string;
    }>();
  });
});
