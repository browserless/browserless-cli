import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

export const startStubAuthServer = async ({
  port = 0,
  deny = false,
  apiKey,
  accessToken = 'stub-access-token',
  log,
} = {}) => {
  let base;
  let registration;
  let authorization;
  let code;
  const client = randomUUID();
  const recorded = {};
  const record = (name, value) => {
    recorded[name] = value;
    if (log) writeFileSync(log, JSON.stringify(recorded));
  };
  const json = (res, status, body) =>
    res
      .writeHead(status, { 'Content-Type': 'application/json' })
      .end(JSON.stringify(body));
  const read = async (req) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    return Buffer.concat(chunks).toString('utf8');
  };
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, base);
      switch (`${req.method} ${url.pathname}`) {
        case 'GET /.well-known/oauth-authorization-server':
          json(res, 200, {
            authorization_endpoint: `${base}/oauth/authorize`,
            registration_endpoint: `${base}/oauth/register`,
            token_endpoint: `${base}/oauth/token`,
            code_challenge_methods_supported: ['S256'],
          });
          break;
        case 'POST /oauth/register':
          registration = JSON.parse(await read(req));
          if (
            !/^http:\/\/127\.0\.0\.1:\d+\/callback$/.test(
              registration.redirect_uris?.[0],
            )
          ) {
            json(res, 400, {});
            break;
          }
          record('register', registration);
          json(res, 201, { client_id: client });
          break;
        case 'GET /oauth/authorize': {
          authorization = Object.fromEntries(url.searchParams);
          record('authorize', authorization);
          if (
            authorization.redirect_uri !== registration?.redirect_uris[0] ||
            authorization.client_id !== client
          ) {
            json(res, 400, {});
            break;
          }
          const target = new URL(authorization.redirect_uri);
          target.searchParams.set('state', authorization.state);
          code = randomUUID();
          target.searchParams.set(
            deny ? 'error' : 'code',
            deny ? 'access_denied' : code,
          );
          res.writeHead(302, { Location: target.href }).end();
          break;
        }
        case 'POST /oauth/token': {
          const form = Object.fromEntries(new URLSearchParams(await read(req)));
          const challenge = createHash('sha256')
            .update(form.code_verifier ?? '')
            .digest('base64url');
          // Record only the derived proof, not the verifier or authorization code.
          record('token', {
            pkce: challenge,
            hasClientSecret: Object.hasOwn(form, 'client_secret'),
          });
          if (
            form.client_id !== client ||
            form.code !== code ||
            form.redirect_uri !== registration?.redirect_uris[0] ||
            challenge !== authorization?.code_challenge ||
            Object.hasOwn(form, 'client_secret')
          ) {
            json(res, 400, {});
            break;
          }
          json(res, 200, { access_token: accessToken, token_type: 'bearer' });
          break;
        }
        case 'POST /graphql':
          if (
            !apiKey ||
            req.headers.authorization !== `Bearer ${accessToken}`
          ) {
            json(res, 401, {});
            break;
          }
          await read(req);
          json(res, 200, { data: { account: { apiKey } } });
          break;
        default:
          json(res, 404, {});
      }
    } catch {
      json(res, 400, {});
    }
  });
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  return {
    url: base,
    recorded,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
};

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const args = process.argv.slice(2);
  const flag = (name) =>
    args.includes(name) ? args[args.indexOf(name) + 1] : undefined;
  const stub = await startStubAuthServer({
    port: Number(flag('--port') ?? 0),
    log: flag('--log'),
    deny: args.includes('--deny'),
    accessToken: process.env.STUB_ACCESS_TOKEN,
    apiKey: process.env.STUB_API_KEY,
  });
  console.log(stub.url);
}
