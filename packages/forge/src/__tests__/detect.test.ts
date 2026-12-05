import { describe, expect, it } from 'vitest';
import { detectForgeRemote } from '../detect.ts';

describe('detectForgeRemote', () => {
  it.each([
    ['https://github.com/acme/repo.git', 'github.com', 'github'],
    ['git@github.com:acme/repo.git', 'github.com', 'github'],
    ['ssh://git@gitlab.com/acme/repo.git', 'gitlab.com', 'gitlab'],
    ['git@gitlab.example.com:acme/repo.git', 'gitlab.example.com', 'gitlab'],
    ['https://code.example.com/acme/repo.git', 'code.example.com', null],
    ['https://GitHub.com/acme/repo.git', 'github.com', 'github'],
  ])('reads the host and forge of %s', (url, host, provider) => {
    expect(detectForgeRemote(url)).toEqual({ host, provider });
  });

  it('reads the host of a remote given with surrounding whitespace', () => {
    expect(detectForgeRemote('  git@github.com:acme/repo.git\n')).toEqual({
      host: 'github.com',
      provider: 'github',
    });
  });

  it.each(['', 'not a remote', 'file:///srv/repo.git', 'https://'])(
    'finds no forge in %j',
    (url) => {
      expect(detectForgeRemote(url)).toBeNull();
    },
  );
});
