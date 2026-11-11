export interface RegistrationInput {
  email: string;
  displayName: string;
  password: string;
}

export function validateRegistration(
  input: unknown
): RegistrationInput {
  if (
    typeof input !== 'object' ||
    input === null ||
    Array.isArray(input)
  ) {
    throw new Error('Invalid registration data');
  }

  const data = input as Record<string, unknown>;

  if (
    typeof data.email !== 'string' ||
    typeof data.displayName !== 'string' ||
    typeof data.password !== 'string'
  ) {
    throw new Error('Email, display name and password are required');
  }

  const email = data.email.trim().toLowerCase();
  const displayName = data.displayName.trim();
  const password = data.password;

  if (
    email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  ) {
    throw new Error('Invalid email address');
  }

  if (displayName.length < 2 || displayName.length > 100) {
    throw new Error('Display name must contain 2–100 characters');
  }

  if (password.length < 12 || password.length > 128) {
    throw new Error('Password must contain 12–128 characters');
  }

  return { email, displayName, password };
}
