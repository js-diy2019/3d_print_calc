import argon2 from 'argon2';

export const MIN_PASSWORD_LENGTH = 10;
export const MAX_PASSWORD_LENGTH = 200;

// OWASP recommendation for argon2id: 19 MiB memory, 2 iterations, 1 degree of parallelism
const OPTIONS = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };

export function hashPassword(password) {
  return argon2.hash(password, OPTIONS);
}

// Verified against when the user does not exist, so the response time doesn't reveal it
let dummyHash;

/** Returns true if `password` matches `hash`. A missing hash still costs one verification. */
export async function verifyPassword(hash, password) {
  if (!hash) {
    dummyHash ??= await hashPassword('dummy password for timing');
    await argon2.verify(dummyHash, password);
    return false;
  }
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}
