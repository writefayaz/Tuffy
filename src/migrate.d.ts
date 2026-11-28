declare module '*/scripts/migrate.mjs' {
  export function migrate(connectionString?: string): Promise<string[]>;
}
