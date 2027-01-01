// Server-only. Replaces the Streamlit [users] password check with a signed, httpOnly session cookie.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SignJWT, jwtVerify } from "jose";

const COOKIE = "ems_session";
const MAX_AGE = 60 * 60 * 24 * 7; // 7 days

function secret(): Uint8Array {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 16) throw new Error("SESSION_SECRET is missing or too short (min 16 chars).");
  return new TextEncoder().encode(s);
}

export function getUsers(): Record<string, string> {
  const raw = process.env.APP_USERS;
  if (!raw) throw new Error('APP_USERS is not set. Example: {"alvin":"password"}');
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error("APP_USERS must be valid JSON, e.g. {\"alvin\":\"password\"}");
  }
}

export function listUsernames(): string[] {
  return Object.keys(getUsers());
}

function sameString(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

/**
 * The key your Gmail script and phone send with each message. It's made from SESSION_SECRET, so there's nothing
 * else to set up; changing SESSION_SECRET changes every key (and logs everyone out).
 */
export function ingestKey(user: string): string {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 16) throw new Error("SESSION_SECRET is missing or too short (min 16 chars).");
  return createHmac("sha256", s).update(`ems-ingest-v1:${user}`).digest("base64url").slice(0, 32);
}

/** Whose key this is, or null. */
export function userForKey(key: string): string | null {
  if (!key || key.length < 20) return null;
  return listUsernames().find((u) => sameString(ingestKey(u), key)) ?? null;
}

export function checkPassword(username: string, password: string): boolean {
  const expected = getUsers()[username];
  if (typeof expected !== "string") return false;
  return sameString(expected, password);
}

export async function createSession(username: string) {
  const token = await new SignJWT({ sub: username })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE}s`)
    .sign(secret());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: MAX_AGE,
  });
}

export async function destroySession() {
  (await cookies()).delete(COOKIE);
}

export async function getCurrentUser(): Promise<string | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret());
    const user = typeof payload.sub === "string" ? payload.sub : null;
    // A user removed from APP_USERS loses access immediately.
    return user && user in getUsers() ? user : null;
  } catch {
    return null;
  }
}

export async function requireUser(): Promise<string> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}
