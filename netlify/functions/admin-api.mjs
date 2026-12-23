import { handleApiRequest } from '../../lib/admin-backend.mjs';

export async function handler(event) {
  const rawBody = event.body
    ? event.isBase64Encoded
      ? Buffer.from(event.body, 'base64')
      : Buffer.from(event.body, 'utf8')
    : Buffer.alloc(0);

  const headers = event.headers || {};
  const proto = String(headers['x-forwarded-proto'] || headers['X-Forwarded-Proto'] || '').toLowerCase();
  const clientIp = String(
    headers['x-nf-client-connection-ip'] ||
      headers['x-forwarded-for'] ||
      headers['X-Forwarded-For'] ||
      'unknown'
  )
    .split(',')[0]
    .trim();

  // Preserve original /api/* path even when routed through Netlify redirects.
  let apiPath = event.path || '';
  if (apiPath.startsWith('/.netlify/functions/admin-api')) {
    const rest = apiPath.slice('/.netlify/functions/admin-api'.length);
    apiPath = rest.startsWith('/api/') ? rest : `/api${rest.startsWith('/') ? rest : `/${rest}`}`;
  }

  const result = await handleApiRequest(
    {
      method: event.httpMethod || 'GET',
      path: apiPath,
      query: event.queryStringParameters || {},
      headers,
      rawBody,
      clientIp,
      isHttps: proto === 'https',
    },
    process.env
  );

  if (result.body instanceof Uint8Array || Buffer.isBuffer(result.body)) {
    return {
      statusCode: result.status,
      headers: result.headers,
      body: Buffer.from(result.body).toString('base64'),
      isBase64Encoded: true,
    };
  }

  return {
    statusCode: result.status,
    headers: result.headers,
    body: result.body,
  };
}
