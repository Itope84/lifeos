import { config, loadDotEnv } from './config.ts';
import { Db } from './db.ts';

loadDotEnv();
const db = new Db(config().dataDir);
const [cmd, ...args] = process.argv.slice(2);

if (cmd === 'invite') {
  const id = args[0] ?? db.people().find((p) => p.admin)?.id;
  const person = id ? db.person(id) : undefined;
  if (!person) {
    console.error(
      `No such person. People: ${
        db
          .people()
          .map((p) => p.id)
          .join(', ') || 'none yet (start the server once)'
      }`,
    );
    process.exit(1);
  }
  console.log(`Sign-in code for ${person.name}: ${db.invite(person.id)} (one use, 30 minutes)`);
} else if (cmd === 'enrol-link') {
  // pnpm cli enrol-link <person id>: the lifeos://enrol link the QR carries, to send as a message (10 minutes, one use).
  const person = db.person(args[0] ?? '');
  const server = process.env.LIFEOS_PUBLIC_URL;
  if (!person || !server)
    throw new Error('Usage: pnpm cli enrol-link <person id> (needs LIFEOS_PUBLIC_URL)');
  const { code, expiresAt } = db.enrolCode(person.id);
  const q = new URLSearchParams({ server, code });
  if (process.env.LIFEOS_HOME_URL) q.set('home', process.env.LIFEOS_HOME_URL);
  console.log(`lifeos://enrol?${q}\nFor ${person.name}; works once, until ${expiresAt}.`);
} else if (cmd === 'add-person') {
  const name = args.join(' ').trim();
  if (!name) throw new Error('Usage: pnpm cli add-person <name>');
  const p = db.addPerson(name);
  console.log(`Added ${p.name} (${p.id}), shell off. Sign-in code: ${db.invite(p.id)}`);
} else if (cmd === 'token') {
  const id = args[0] ?? '';
  if (!db.person(id)) throw new Error('Usage: pnpm cli token <person id> [label]');
  console.log(db.mintToken(id, args[1] ?? 'cli'));
} else if (cmd === 'people') {
  for (const p of db.people())
    console.log(`${p.id}\t${p.name}\tshell ${p.shell ? 'on' : 'off'}${p.admin ? '\towner' : ''}`);
} else {
  console.log(
    'pnpm cli invite [person] | add-person <name> | token <person> [label] | enrol-link <person> | people',
  );
}
