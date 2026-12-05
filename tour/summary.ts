import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Step } from './kit';
import { TOUR_OUT } from './seed';

/**
 * Playwright globalTeardown — turns tour-results/steps.jsonl into a readable
 * tour-results/summary.md: totals per role, every failure and warning with the
 * page it happened on and its screenshot, and the full list of pages + links
 * that were checked.
 */
export default async function globalTeardown() {
  const file = path.join(TOUR_OUT, 'steps.jsonl');
  if (!existsSync(file)) return;
  const steps: Step[] = readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Step);

  const roles = [...new Set(steps.map((s) => s.role))];
  const count = (list: Step[], st: Step['status']) => list.filter((s) => s.status === st).length;
  const icon = { pass: '✅', warn: '⚠️', fail: '❌' } as const;
  const cell = (s?: string) => (s || '').replace(/\|/g, '\\|');

  const lines: string[] = [
    '# App tour — results',
    '',
    `Run finished ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST · ${steps.length} checks`,
    '',
    `**${count(steps, 'pass')} passed · ${count(steps, 'warn')} warnings · ${count(steps, 'fail')} failed**`,
    '',
    '| Panel | Pages | Links clicked | Flows | ✅ | ⚠️ | ❌ |',
    '|---|---|---|---|---|---|---|',
    ...roles.map((r) => {
      const rs = steps.filter((s) => s.role === r);
      const k = (kind: Step['kind']) => rs.filter((s) => s.kind === kind).length;
      return `| ${r} | ${k('page')} | ${k('link')} | ${k('flow') + k('menu')} | ${count(rs, 'pass')} | ${count(rs, 'warn')} | ${count(rs, 'fail')} |`;
    }),
    '',
  ];

  const problems = steps.filter((s) => s.status !== 'pass');
  lines.push('## Problems found', '');
  if (!problems.length) lines.push('None — every page, link and flow passed.', '');
  else {
    lines.push('| | Panel | What | From | Landed on | Details | Screenshot |', '|---|---|---|---|---|---|---|');
    for (const s of problems.sort((a, b) => (a.status === b.status ? 0 : a.status === 'fail' ? -1 : 1))) {
      lines.push(
        `| ${icon[s.status]} | ${s.role} | ${cell(`${s.kind}: ${s.name}`)} | ${cell(s.from)} | ${cell(s.to)} | ${cell(s.issues.join('<br>'))} | ${s.screenshot ? `[view](${s.screenshot})` : ''} |`
      );
    }
    lines.push('');
  }

  lines.push('## Everything that was checked', '');
  for (const r of roles) {
    lines.push(`### ${r}`, '', '| | Type | What | From | Landed on | Time |', '|---|---|---|---|---|---|');
    for (const s of steps.filter((x) => x.role === r)) {
      lines.push(
        `| ${icon[s.status]} | ${s.kind} | ${cell(s.name)} | ${cell(s.from)} | ${cell(s.to)} | ${(s.ms / 1000).toFixed(1)}s |`
      );
    }
    lines.push('');
  }
  lines.push(
    'Videos and traces: open `tour-results/report/index.html` (or `npx playwright show-report tour-results/report`).',
    ''
  );

  writeFileSync(path.join(TOUR_OUT, 'summary.md'), lines.join('\n'));
  console.log(
    `\n[tour] ${count(steps, 'pass')} passed · ${count(steps, 'warn')} warnings · ${count(steps, 'fail')} failed → ${path.join(TOUR_OUT, 'summary.md')}\n`
  );
}
