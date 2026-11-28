/** OS credentials are handled exclusively by the operating system. */
export interface Security {
  available(): Promise<boolean>;
  verify(reason: string, signal: AbortSignal): Promise<boolean>;
  lock(signal: AbortSignal): Promise<boolean>;
}
export const unavailableSecurity: Security = {
  available: async () => false, verify: async () => false, lock: async () => false,
};
