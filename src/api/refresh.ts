import { ClientOptions } from './client.js';
import { ProfileResponse, UploadParams, writeProfile } from './upload.js';

export type RefreshParams = UploadParams;

/**
 * POST /profile/refresh — strict replace. 404 if no profile by that name
 * exists for this token. Reuses the existing profile id and storage_key
 * server-side so anyone with `?profile=<name>` keeps seeing a valid
 * artifact at every moment.
 */
export const refreshProfile = (
  client: ClientOptions,
  params: RefreshParams,
): Promise<ProfileResponse> => writeProfile(client, params, '/profile/refresh');
