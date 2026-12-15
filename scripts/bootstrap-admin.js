import { createInterface } from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { connectDatabase } from '../src/database/connect.js';
import { env } from '../src/config/env.js';
import { StaffUser } from '../src/models/StaffUser.js';
import { hashPassword, writeAudit } from '../src/modules/auth/auth.service.js';

function promptHidden(label) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
    throw new Error('Password prompt requires an interactive terminal; set BOOTSTRAP_ADMIN_PASSWORD instead.');
  }

  return new Promise((resolve, reject) => {
    stdout.write(label);
    let value = '';
    const onData = (chunk) => {
      const character = chunk.toString('utf8');
      if (character === '\u0003') {
        stdin.off('data', onData);
        stdin.setRawMode(false);
        stdin.pause();
        reject(new Error('Bootstrap cancelled.'));
      } else if (character === '\r' || character === '\n') {
        stdin.off('data', onData);
        stdin.setRawMode(false);
        stdin.pause();
        stdout.write('\n');
        resolve(value);
      } else if (character === '\u007f') {
        value = value.slice(0, -1);
      } else {
        value += character;
      }
    };

    stdin.setRawMode(true);
    stdin.resume();
    stdin.on('data', onData);
  });
}

let readline;
try {
  await connectDatabase();
  if (StaffUser.db.readyState !== 1) throw new Error('MongoDB is not connected.');
  if (await StaffUser.exists({ role: 'ADMIN' })) {
    console.info('An administrator already exists. No account was created.');
  } else {
    readline = createInterface({ input: stdin, output: stdout });
    const username = (process.env.BOOTSTRAP_ADMIN_USERNAME || await readline.question('Admin username: ')).trim().toLowerCase();
    const displayName = (process.env.BOOTSTRAP_ADMIN_DISPLAY_NAME || await readline.question('Admin display name: ')).trim();
    readline.close();
    readline = undefined;

    const password = process.env.BOOTSTRAP_ADMIN_PASSWORD || await promptHidden('Admin password (hidden): ');
    const confirmation = process.env.BOOTSTRAP_ADMIN_PASSWORD ? password : await promptHidden('Confirm password (hidden): ');

    if (!/^[a-z0-9._-]{3,64}$/.test(username)) throw new Error('Username must be 3–64 characters (letters, numbers, dot, underscore, or hyphen).');
    if (!displayName || displayName.length > 100) throw new Error('Display name must contain 1–100 characters.');
    if (password.length < 8 || password.length > 200) throw new Error('Password must contain 8–200 characters.');
    if (password !== confirmation) throw new Error('Password confirmation does not match.');

    if (await StaffUser.exists({ role: 'ADMIN' })) {
      console.info('An administrator already exists. No account was created.');
    } else {
      const user = await StaffUser.create({
        username,
        displayName,
        passwordHash: await hashPassword(password),
        role: 'ADMIN',
        isActive: true,
      });
      await writeAudit({
        actorUserId: user._id,
        action: 'STAFF_ADMIN_BOOTSTRAPPED',
        requestId: `bootstrap-${process.pid}`,
        entityId: user._id,
        after: { username: user.username, role: user.role, isActive: user.isActive },
      });
      console.info(`Administrator account created for ${user.username}.`);
    }
  }
} catch (error) {
  console.error(`Admin bootstrap failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  readline?.close();
  await StaffUser.db?.close().catch(() => {});
}
