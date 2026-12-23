import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { hashPassword } from '../lib/admin-backend.mjs';

const rl = readline.createInterface({ input, output });
try {
  const password = await rl.question('Enter admin password to hash: ');
  if (!password || password.length < 10) {
    console.error('Use a password of at least 10 characters.');
    process.exitCode = 1;
  } else {
    console.log('\nAdd this line to your .env or host environment variables:\n');
    console.log(`ADMIN_PASSWORD_HASH=${hashPassword(password)}`);
  }
} finally {
  rl.close();
}
