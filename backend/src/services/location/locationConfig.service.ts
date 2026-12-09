import { ConfigurationVersionService, type PublishContext } from "../../location-platform/config/ConfigurationVersionService.js";

/**
 * Compatibility facade over ConfigurationVersionService.
 * Ensures all legacy callers and the new location platform share one authoritative config version.
 */
export class LocationConfigService {
  static async getVersion(): Promise<number> {
    return ConfigurationVersionService.getVersion();
  }

  static syncVersionFromRemote(version?: number | null): void {
    ConfigurationVersionService.syncVersionFromRemote(version);
  }

  static async bumpVersion(context?: PublishContext): Promise<number> {
    return ConfigurationVersionService.bumpVersion(context);
  }

  static resetInMemoryForTest(version: number | null = null): void {
    ConfigurationVersionService.resetInMemoryForTest(version);
  }
}
