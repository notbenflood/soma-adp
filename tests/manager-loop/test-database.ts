export function requireIsolatedDatabaseUrl(value: string | undefined) {
  if (!value) throw new Error("Provide a disposable Manager loop PostgreSQL database URL.");
  const url = new URL(value);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" || !url.port || url.search ||
      !/^\/manager_loop_[a-z0-9_]+_test$/.test(url.pathname)) {
    throw new Error("Use a disposable manager_loop_*_test database on loopback.");
  }
  return value;
}
