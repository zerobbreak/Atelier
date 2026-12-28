import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { beforeAll, describe, expect, it } from "vitest";
import { createVerifier } from "./auth.ts";

const ISS = "https://ep-test.neonauth.example.aws.neon.tech";
let sign: (claims: Record<string, unknown>, opts?: { iss?: string; aud?: string; exp?: string; alg?: "EdDSA" }) => Promise<string>;
let otherKeyToken: string;
let verify: ReturnType<typeof createVerifier>;

beforeAll(async () => {
  const { privateKey, publicKey } = await generateKeyPair("EdDSA", { crv: "Ed25519" });
  const jwk: JWK = { ...(await exportJWK(publicKey)), kid: "k1", alg: "EdDSA" };
  verify = createVerifier({ jwks: createLocalJWKSet({ keys: [jwk] }), issuer: ISS });
  sign = (claims, o = {}) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: "EdDSA", kid: "k1" })
      .setIssuedAt()
      .setIssuer(o.iss ?? ISS)
      .setAudience(o.aud ?? ISS)
      .setExpirationTime(o.exp ?? "15m")
      .sign(privateKey);
  const other = await generateKeyPair("EdDSA", { crv: "Ed25519" });
  otherKeyToken = await new SignJWT({ sub: "u1" }).setProtectedHeader({ alg: "EdDSA", kid: "k1" }).setIssuer(ISS).setAudience(ISS).setExpirationTime("15m").sign(other.privateKey);
});

describe("createVerifier", () => {
  it("accepts a Neon Auth shaped token and returns the caller", async () => {
    expect(await verify(await sign({ sub: "u1", email: "a@b.co", name: "A" }))).toEqual({ userId: "u1", email: "a@b.co", name: "A" });
  });

  it("rejects wrong issuer, wrong audience, expired, missing sub, foreign key and junk", async () => {
    expect(await verify(await sign({ sub: "u1" }, { iss: "https://evil.example" }))).toBeNull();
    expect(await verify(await sign({ sub: "u1" }, { aud: "https://evil.example" }))).toBeNull();
    expect(await verify(await sign({ sub: "u1" }, { exp: "-1m" }))).toBeNull();
    expect(await verify(await sign({}))).toBeNull();
    expect(await verify(otherKeyToken)).toBeNull();
    expect(await verify("not.a.jwt")).toBeNull();
  });
});
