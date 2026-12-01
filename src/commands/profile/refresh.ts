import { Command } from 'commander';
import {
  loadSourceCandidates,
  matchesBrowser,
} from '../../browsers/discover.js';
import {
  addClientFlags,
  buildClient,
  printJson,
} from '../../cli-utils/client.js';
import {
  addCaptureFlags,
  buildCaptureSettings,
  CaptureFlags,
  mergeStoredSettings,
  printEffectiveSettings,
  runCapture,
} from '../../cli-utils/capture-runner.js';
import { getProfile } from '../../api/profiles.js';
import { refreshProfile } from '../../api/refresh.js';
import { withProfileSetup } from '../../telemetry/profile-setup.js';
import { terminalSafe } from '../../utils/terminal.js';

interface Options extends CaptureFlags {
  attemptId?: string;
  token?: string;
  server?: string;
  region?: string;
  name?: string;
  json?: boolean;
}

const action = (opts: Options): Promise<void> =>
  withProfileSetup(opts.attemptId, 'refresh', async (setup) => {
    // Profile first: the settings must be in hand before the browser runs, and a 404
    // then surfaces before any capture work.
    const client = await buildClient(opts);
    const existing = await getProfile(client, opts.name!);
    // Read the opt-out from argv BEFORE merging: `mergeStoredSettings` also sets
    // `defaultExcludes: false` when replaying a stored list, so afterwards the two are
    // indistinguishable and the printout cannot tell whether the config was suppressed.
    const userOptedOut = opts.defaultExcludes === false;
    const flags = mergeStoredSettings(opts, existing.captureSettings);
    const stored = existing.captureSettings;
    let changedBrowser = false;
    if (stored?.profileDir !== undefined && opts.browser !== undefined) {
      const candidates = await loadSourceCandidates(opts.browser, opts.profile);
      changedBrowser = candidates.some(
        (candidate) => !matchesBrowser(stored.browser ?? '', candidate),
      );
    }
    if (changedBrowser) {
      if (opts.profile === undefined) delete flags.profile;
      if (opts.passwordStore === undefined) delete flags.passwordStore;
    }
    printEffectiveSettings(flags, existing.captureSettings, { userOptedOut });

    const profileDir =
      !changedBrowser &&
      opts.profile === undefined &&
      flags.browser !== undefined
        ? stored?.profileDir
        : undefined;
    const result = await runCapture({
      flags:
        profileDir === undefined ? flags : { ...flags, profile: profileDir },
      requiresDisclaimer: true,
      missingSource: changedBrowser ? 'flags' : 'stored-settings',
      exactSource: profileDir !== undefined,
    });
    setup.ready();

    process.stderr.write(
      `> Refreshing profile "${opts.name}" on ${client.server}\n`,
    );
    setup.submit();
    const response = await refreshProfile(client, {
      attemptId: setup.attemptId,
      name: opts.name!,
      state: result.state,
      serialized: result.serialized,
      captureSettings: buildCaptureSettings(
        flags,
        result.diagnostics,
        'refresh',
        result.source,
      ),
    });

    if (opts.json) {
      printJson(response);
      return;
    }

    console.log(`✓ Profile "${terminalSafe(response.name)}" refreshed`);
    console.log(`  id:       ${terminalSafe(response.id)}`);
    console.log(`  cookies:  ${terminalSafe(response.cookieCount)}`);
    console.log(`  origins:  ${terminalSafe(response.originCount)}`);
    console.log(`  updated:  ${terminalSafe(response.updatedAt)}`);
  });

export const registerRefresh = (parent: Command): void => {
  const cmd = parent
    .command('refresh')
    .description(
      'Capture a local browser profile and replace an existing cloud profile in place',
    )
    .requiredOption(
      '--name <name>',
      'Name of the existing cloud profile to refresh',
    )
    .option('--attempt-id <UUID>', 'Optional setup correlation ID');
  addCaptureFlags(addClientFlags(cmd), { sourceOptional: true }).action(action);
};
