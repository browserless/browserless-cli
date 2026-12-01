import { expect } from 'chai';
import { fetchAccountApiKey } from './account-key.js';
import { startStubServer } from '../test-helpers/stub-server.js';

describe('account key after browser sign-in', () => {
  it('reports an HTTP 200 GraphQL account error without exposing its message or assuming the account is missing', async () => {
    const stub = await startStubServer();
    const accessToken = 'synthetic-session';
    stub.setResponse(
      200,
      JSON.stringify({
        data: { account: null },
        errors: [{ message: accessToken }],
      }),
    );
    try {
      const outcome = await fetchAccountApiKey({
        apiBase: stub.url,
        accessToken,
      }).catch((err: unknown) => err);
      expect(outcome).to.have.property('code', 'sign-in-key-fetch-failed');
      expect(outcome)
        .to.have.property('message')
        .that.does.not.contain(accessToken);
      expect(stub.recorded[0]?.body).to.equal(
        JSON.stringify({ query: '{ account { apiKey } }' }),
      );
    } finally {
      await stub.close();
    }
  });
});
