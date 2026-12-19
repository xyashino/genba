import { ORDER_TYPES } from '@repo/contracts/enums';
import { describe, expect, it } from 'vitest';
import { orderBranchOf, parseOrderBranch } from '../branch.ts';

describe('orderBranchOf', () => {
  it('uses genba prefix when type is omitted or null', () => {
    expect(orderBranchOf('add-login')).toBe('genba/add-login');
    expect(orderBranchOf('add-login', null)).toBe('genba/add-login');
  });

  it('uses conventional commit prefix when type is provided', () => {
    for (const type of ORDER_TYPES) {
      expect(orderBranchOf('add-login', type)).toBe(`${type}/add-login`);
    }
  });
});

describe('parseOrderBranch', () => {
  it('parses genba and conventional order branches', () => {
    expect(parseOrderBranch('genba/add-login')).toEqual({
      slug: 'add-login',
      branch: 'genba/add-login',
      type: null,
    });
    expect(parseOrderBranch('feat/add-login')).toEqual({
      slug: 'add-login',
      branch: 'feat/add-login',
      type: 'feat',
    });
    expect(parseOrderBranch('fix/crash-on-null')).toEqual({
      slug: 'crash-on-null',
      branch: 'fix/crash-on-null',
      type: 'fix',
    });
  });

  it('rejects non-order branches and malformed names', () => {
    for (const branch of [
      'main',
      'feature/add-login',
      'wip/notes',
      'feat/',
      '/add-login',
      'genba/',
    ]) {
      expect(parseOrderBranch(branch)).toBeNull();
    }
  });
});
