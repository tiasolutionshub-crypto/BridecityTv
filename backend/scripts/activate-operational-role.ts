import { db } from '../src/database';
import {
  activateLocalOperationalRole,
  LocalOperationalRoleError,
  type OperationalRole
} from '../src/local-operational-role-service';

function usage(): string {
  return (
    'Usage: activate-operational-role --owner-email <email> ' +
    '--role approved_moderator|tv_director --confirm-owner'
  );
}

async function main() {
  const args = process.argv.slice(2);
  const emailIndex = args.indexOf('--owner-email');
  const roleIndex = args.indexOf('--role');
  const ownerEmail = emailIndex >= 0 ? args[emailIndex + 1] : undefined;
  const role = roleIndex >= 0
    ? args[roleIndex + 1] as OperationalRole | undefined
    : undefined;

  if (
    !ownerEmail ||
    !role ||
    !args.includes('--confirm-owner')
  ) {
    console.error(usage());
    process.exitCode = 1;
    return;
  }

  try {
    const result = await activateLocalOperationalRole(
      ownerEmail,
      role
    );
    console.log(JSON.stringify({
      status: result.status,
      initialized: result.changed,
      userId: result.userId,
      email: result.email,
      role: result.role
    }));
  } catch (error) {
    if (error instanceof LocalOperationalRoleError) {
      console.error(error.message);
      process.exitCode = error.statusCode >= 500 ? 1 : 2;
    } else {
      console.error('Unexpected operational role activation failure');
      process.exitCode = 1;
    }
  } finally {
    await db.end();
  }
}

void main();
