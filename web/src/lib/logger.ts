/** Basic client logging: errors go to the console with context; one place to send them to a service later. */
export const logger = {
  error(message: string, context: Record<string, unknown> = {}): void {
    console.error(`[exo] ${message}`, context);
  },
  info(message: string, context: Record<string, unknown> = {}): void {
    if (import.meta.env.DEV) console.info(`[exo] ${message}`, context);
  },
};
