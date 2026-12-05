import { applicationDefault, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const [uid, action = 'grant'] = process.argv.slice(2);
if (!uid || !['grant', 'revoke'].includes(action)) {
  console.error('Usage: npm run set-admin -- <firebase-user-uid> [grant|revoke]');
  process.exit(1);
}

initializeApp({ credential: applicationDefault() });

const auth = getAuth();
const user = await auth.getUser(uid);
const claims = { ...user.customClaims };
if (action === 'grant') claims.admin = true;
else delete claims.admin;
await auth.setCustomUserClaims(uid, claims);

console.log(`Admin access ${action === 'grant' ? 'granted to' : 'removed from'} ${uid}.`);
console.log('The user must sign out and back in (or refresh their ID token) for this to take effect.');
