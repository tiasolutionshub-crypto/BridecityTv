export class DatabaseConfigurationError extends Error {
  constructor(missingNames: string[]) {
    super(
      `Database configuration is incomplete: missing ${missingNames.join(', ')}`
    );
    this.name = 'DatabaseConfigurationError';
  }
}

export class ConferenceLifecycleConfigurationError extends Error {
  constructor() {
    super(
      'BCC_DISABLE_CONFERENCE_LIFECYCLE must be true for local backend startup'
    );
    this.name = 'ConferenceLifecycleConfigurationError';
  }
}

export function validateDatabaseConfiguration(
  env: NodeJS.ProcessEnv = process.env
): void {
  const requiredNames = [
    'DB_HOST',
    'DB_PORT',
    'DB_NAME',
    'DB_USER',
    'DB_PASSWORD'
  ];
  const missingNames = requiredNames.filter(name =>
    typeof env[name] !== 'string' || env[name]?.trim() === ''
  );

  if (missingNames.length > 0) {
    throw new DatabaseConfigurationError(missingNames);
  }

  const port = Number(env.DB_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new DatabaseConfigurationError(['DB_PORT']);
  }
}

export function requireConferenceLifecycleDisabled(
  env: NodeJS.ProcessEnv = process.env
): void {
  if (env.BCC_DISABLE_CONFERENCE_LIFECYCLE !== 'true') {
    throw new ConferenceLifecycleConfigurationError();
  }
}
