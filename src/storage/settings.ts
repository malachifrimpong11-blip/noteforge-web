import { DEFAULT_SETTINGS } from '../models/defaults';
import type { AppSettings } from '../models/types';
import type { RepoContext } from './context';
import { guard } from './errors';

export class SettingsRepo {
  constructor(private readonly ctx: RepoContext) {}

  /** Stored settings merged over defaults, so new settings get sane values after upgrades. */
  get(): Promise<AppSettings> {
    return guard(async () => {
      const rec = await this.ctx.db.settings.get('app');
      return mergeSettings(rec?.value);
    });
  }

  update(patch: Partial<AppSettings>): Promise<AppSettings> {
    const { db } = this.ctx;
    return guard(() =>
      db.transaction('rw', db.settings, async () => {
        const rec = await db.settings.get('app');
        const next = mergeSettings({ ...mergeSettings(rec?.value), ...patch });
        await db.settings.put({ key: 'app', value: next });
        return next;
      }),
    );
  }
}

function mergeSettings(stored: Partial<AppSettings> | undefined): AppSettings {
  const merged: AppSettings = {
    ...DEFAULT_SETTINGS,
    ...stored,
    toolPresets: { ...DEFAULT_SETTINGS.toolPresets, ...stored?.toolPresets },
  };
  // Settings saved before penOnlyChosen existed carried the old "pen only" default
  // without the user picking it; give them the new default (fingers draw until a Pencil is used).
  if (stored && stored.penOnlyChosen === undefined) {
    merged.penOnly = DEFAULT_SETTINGS.penOnly;
    merged.penOnlyChosen = false;
  }
  return merged;
}
