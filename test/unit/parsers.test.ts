import { describe, expect, it } from 'vitest';
import { parseDockerPs } from '../../src/core/parsers/docker';
import { parseEnvHints } from '../../src/core/parsers/env';
import { parseLaunchctl, parsePlistPath } from '../../src/core/parsers/launchctl';
import { parseCwds, parseListeners } from '../../src/core/parsers/lsof';
import { parseNetstat } from '../../src/core/parsers/netstat';
import { parseProcesses } from '../../src/core/parsers/ps';

describe('parseListeners', () => {
  it('reads wildcard, IPv4 and bracketed IPv6 addresses per process', () => {
    const out = 'p688\nf9\nn*:7000\nf10\nn127.0.0.1:5173\np700\nf3\nn[::1]:5173\n';
    expect(parseListeners(out)).toEqual([
      { pid: 688, address: '*', port: 7000 },
      { pid: 688, address: '127.0.0.1', port: 5173 },
      { pid: 700, address: '::1', port: 5173 },
    ]);
  });

  it('ignores names without a numeric port and names before any pid', () => {
    expect(parseListeners('n*:1\np5\nn*:*\nnfoo\n')).toEqual([]);
  });
});

describe('parseCwds', () => {
  it('maps pids to working directories, keeping spaces', () => {
    expect(parseCwds('p1\nfcwd\nn/\np2\nfcwd\nn/Users/a/My Project\n')).toEqual(
      new Map([
        [1, '/'],
        [2, '/Users/a/My Project'],
      ]),
    );
  });
});

describe('parseNetstat', () => {
  const header =
    'Proto Recv-Q Send-Q  Local Address  Foreign Address  (state)  rxbytes txbytes rhiwat shiwat process:pid state options';
  const line = (proto: string, local: string, owner: string, state = 'LISTEN') =>
    `${proto}       0      0  ${local}        *.*        ${state}      0      0  131072  131072   ${owner}  00100 00000006 000000 0000 1 0 000000`;

  it('reads listeners, including process names with spaces', () => {
    const out = [
      header,
      line('tcp4', '127.0.0.1.6768', 'Orca:45459'),
      line('tcp6', '*.55275', 'rapportd:697'),
      line('tcp46', 'fe80::1%lo0.8021', 'Code Helper (Plugin):12'),
    ].join('\n');
    expect(parseNetstat(out)).toEqual([
      { pid: 45459, address: '127.0.0.1', port: 6768 },
      { pid: 697, address: '*', port: 55275 },
      { pid: 12, address: 'fe80::1%lo0', port: 8021 },
    ]);
  });

  it('skips connections that are not listening', () => {
    expect(parseNetstat(line('tcp4', '127.0.0.1.1', 'a:1', 'ESTABLISHED'))).toEqual([]);
  });
});

describe('parseProcesses', () => {
  it('joins arguments with executable paths', () => {
    const ps =
      '    1     0     0 Fri Nov 20 10:08:42 2026     /sbin/launchd\n' +
      ' 4242     1   501 Tue Dec  1 09:00:00 2026     npm run dev\n' +
      'garbage\n';
    const comm = '    1 /sbin/launchd\n 4242 /Users/a/My Tools/node\n';
    const table = parseProcesses(ps, comm);
    expect(table.size).toBe(2);
    expect(table.get(4242)).toEqual({
      pid: 4242,
      ppid: 1,
      uid: 501,
      startedAt: 'Tue Dec  1 09:00:00 2026',
      command: 'npm run dev',
      exe: '/Users/a/My Tools/node',
    });
  });

  it('falls back to the first argument when comm is missing', () => {
    const table = parseProcesses('7 1 501 Fri Nov 20 10:08:42 2026 /bin/x -a', '');
    expect(table.get(7)?.exe).toBe('/bin/x');
  });
});

describe('parseEnvHints', () => {
  it('keeps only whitelisted keys and never other variables', () => {
    const out =
      '10 node server.js API_TOKEN=secret TERM_PROGRAM=ghostty CLAUDECODE=1 HOME=/Users/a\n' +
      '11 sleep 1 HOME=/Users/a\n';
    const hints = parseEnvHints(out);
    expect(hints.get(10)).toEqual({ TERM_PROGRAM: 'ghostty', CLAUDECODE: '1' });
    expect(hints.has(11)).toBe(false);
    expect(JSON.stringify([...hints])).not.toContain('secret');
  });

  it('prefers the environment over a look-alike argument', () => {
    const hints = parseEnvHints('10 run TERM_PROGRAM=fake x TERM_PROGRAM=iTerm.app\n');
    expect(hints.get(10)?.TERM_PROGRAM).toBe('iTerm.app');
  });
});

describe('launchctl', () => {
  it('maps running jobs and skips app instances and stopped jobs', () => {
    const out =
      'PID\tStatus\tLabel\n-\t0\tcom.apple.x\n42\t0\thomebrew.mxcl.redis\n43\t0\tapplication.com.foo.1.2\n';
    expect(parseLaunchctl(out)).toEqual(new Map([[42, 'homebrew.mxcl.redis']]));
  });

  it('finds the plist path in print output', () => {
    expect(parsePlistPath('gui/501/x = {\n\tpath = /Users/a/Library/LaunchAgents/x.plist\n}')).toBe(
      '/Users/a/Library/LaunchAgents/x.plist',
    );
    expect(parsePlistPath('nothing')).toBeUndefined();
  });
});

describe('parseDockerPs', () => {
  it('reads published ports, ranges and the compose project', () => {
    const row = {
      ID: 'abc123',
      Names: 'shop-db-1',
      Image: 'postgres:16',
      Ports:
        '0.0.0.0:5432->5432/tcp, [::]:5432->5432/tcp, 127.0.0.1:8000-8001->80-81/tcp, 6379/tcp',
      Labels: 'a=b,com.docker.compose.project=shop',
    };
    expect(parseDockerPs(`${JSON.stringify(row)}\n`)).toEqual([
      {
        containerId: 'abc123',
        container: 'shop-db-1',
        image: 'postgres:16',
        composeProject: 'shop',
        ports: [
          { port: 5432, addresses: ['0.0.0.0', '::'] },
          { port: 8000, addresses: ['127.0.0.1'] },
          { port: 8001, addresses: ['127.0.0.1'] },
        ],
      },
    ]);
  });

  it('skips unpublished containers, UDP ports and broken lines', () => {
    const quiet = { ID: 'a', Names: 'n', Image: 'i', Ports: '0.0.0.0:53->53/udp', Labels: '' };
    expect(parseDockerPs(`not json\n{"ID":1}\n${JSON.stringify(quiet)}\n`)).toEqual([]);
  });
});
