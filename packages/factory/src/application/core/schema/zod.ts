import type {
  ContractIn,
  ContractInput,
  RawInput,
  ZodContract,
} from '@repo/contract-kit/types';
import { z } from 'zod';
import { BadRequest, InternalServer } from '../error-handling.ts';
import type { ProcedureOutput, ProcedureSchema } from '../procedure.ts';

export type InferContractOut<TOut extends Record<number, z.ZodType>> = Extract<
  { [K in keyof TOut]: z.output<TOut[K]> }[keyof TOut],
  ProcedureOutput
>;

export interface ZodProcedureSchema<
  TContract extends ZodContract,
> extends ProcedureSchema<
  ContractInput<TContract>,
  InferContractOut<TContract['out']>
> {
  readonly contract: TContract;
}

const parseSection = (
  contract: ZodContract,
  section: keyof ContractIn,
  value: unknown,
): unknown => {
  const schema = contract.in?.[section];
  if (schema === undefined) return undefined;
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new BadRequest(
    `invalid request ${section}:\n${z.prettifyError(result.error)}`,
  );
};

const checkOutput = <TOut extends ProcedureOutput>(
  contract: ZodContract,
  output: TOut,
): TOut => {
  const schema = contract.out[output.code];
  if (schema === undefined) {
    throw new InternalServer(`undeclared response code ${output.code}`);
  }
  const result = schema.safeParse(output);
  if (!result.success) {
    throw new InternalServer(
      `response does not match contract ${output.code}:\n${z.prettifyError(result.error)}`,
    );
  }
  return output;
};

export const withZodSchema = <TContract extends ZodContract>(
  contract: TContract,
): ZodProcedureSchema<TContract> => ({
  contract,
  parseInput: (raw) => {
    const input = (raw ?? {}) as Partial<RawInput>;
    return {
      params: parseSection(contract, 'params', input.params),
      query: parseSection(contract, 'query', input.query),
      body: parseSection(contract, 'body', input.body),
    } as ContractInput<TContract>;
  },
  parseOutput: (output) => checkOutput(contract, output),
});
