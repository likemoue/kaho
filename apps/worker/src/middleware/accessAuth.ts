import type { MiddlewareHandler } from "hono";
import { createRemoteJWKSet, jwtVerify } from "jose";

export interface AuthVariables {
  userEmail: string;
}

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

function getJwks(teamDomain: string) {
  const normalized = teamDomain.replace(/\/+$/, "");
  let jwks = jwksCache.get(normalized);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`${normalized}/cdn-cgi/access/certs`));
    jwksCache.set(normalized, jwks);
  }
  return jwks;
}

function readCookie(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) {
      return decodeURIComponent(rest.join("="));
    }
  }
  return null;
}

export async function verifyCloudflareAccessJwt(
  token: string,
  teamDomain: string,
  aud: string,
): Promise<string> {
  const normalizedDomain = teamDomain.replace(/\/+$/, "");
  const jwks = getJwks(normalizedDomain);
  const { payload } = await jwtVerify(token, jwks, {
    issuer: normalizedDomain,
    audience: aud,
  });

  const email = typeof payload.email === "string" ? payload.email.trim() : "";
  if (!email) {
    throw new Error("Access JWT is missing email claim");
  }
  return email;
}

export const requireCloudflareAccess: MiddlewareHandler<{
  Bindings: Env;
  Variables: AuthVariables;
}> = async (c, next) => {
  if (c.env.DEV_AUTH_BYPASS === "true") {
    const devEmail = c.req.header("x-dev-email") || c.env.DEV_AUTH_EMAIL || "dev@localhost";
    c.set("userEmail", devEmail);
    await next();
    return;
  }

  const teamDomain = c.env.CF_ACCESS_TEAM_DOMAIN?.trim();
  const aud = c.env.CF_ACCESS_AUD?.trim();
  if (!teamDomain || !aud) {
    console.error(
      JSON.stringify({
        message: "access_config_missing",
        hasTeamDomain: Boolean(teamDomain),
        hasAud: Boolean(aud),
      }),
    );
    return c.json({ error: "UNAUTHORIZED", message: "Cloudflare Access is not configured" }, 401);
  }

  const token =
    c.req.header("cf-access-jwt-assertion") ||
    readCookie(c.req.header("cookie"), "CF_Authorization");

  if (!token) {
    return c.json({ error: "UNAUTHORIZED", message: "Missing Cloudflare Access token" }, 401);
  }

  try {
    const email = await verifyCloudflareAccessJwt(token, teamDomain, aud);
    c.set("userEmail", email);
    await next();
  } catch (err) {
    console.error(
      JSON.stringify({
        message: "access_jwt_invalid",
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return c.json({ error: "FORBIDDEN", message: "Invalid Cloudflare Access token" }, 403);
  }
};
