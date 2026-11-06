import { Pool, type PoolConfig } from "pg";
import { readFileSync } from "node:fs";
import { Signer } from "@aws-sdk/rds-signer";

export function poolConfig(env: NodeJS.ProcessEnv = process.env): PoolConfig {
  const common = {
    max: 5,
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 30000,
  };
  if (!env.PGHOST) {
    if (env.DB_AUTH === "iam") throw new Error("PGHOST is required for IAM database authentication");
    return { ...common, connectionString: env.DATABASE_URL ?? "postgresql://daily_pour@127.0.0.1:5432/daily_pour" };
  }
  if (!env.DB_TLS_CA) throw new Error("DB_TLS_CA is required for remote database connections");
  const port = Number(env.PGPORT ?? 5432);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PGPORT");
  const config: PoolConfig = {
    ...common, host: env.PGHOST, port, user: env.PGUSER ?? "daily_pour_api",
    database: env.PGDATABASE ?? "dailypour",
    ssl: { ca: readFileSync(env.DB_TLS_CA, "utf8"), rejectUnauthorized: true },
  };
  if (env.DB_AUTH === "iam") {
    if (!env.AWS_REGION) throw new Error("AWS_REGION is required for IAM database authentication");
    const signer = new Signer({ hostname: env.PGHOST, port, username: config.user!, region: env.AWS_REGION });
    config.password = () => signer.getAuthToken();
  } else {
    if (!env.PGPASSWORD) throw new Error("PGPASSWORD is required for migration database connections");
    config.password = env.PGPASSWORD;
  }
  return config;
}

export function createPool() { return new Pool(poolConfig()); }
