function serviceConfig() {
  const baseUrl = (process.env.ORACLE_SERVICE_URL || process.env.ML_SERVICE_URL || 'http://127.0.0.1:8010').replace(/\/+$/, '');
  const token = process.env.ML_SERVICE_TOKEN;
  return token ? { baseUrl, token } : null;
}

async function callOracle(method, path, { body, headers = {}, timeoutMs = 30_000 } = {}) {
  const config = serviceConfig();
  if (!config) return { status: 503, body: { message: 'Knowledge service authentication is not configured.' } };
  try {
    const response = await fetch(`${config.baseUrl}/internal/v1/knowledge${path}`, {
      method,
      headers: { 'X-ML-Service-Token': config.token, ...headers },
      ...(body === undefined ? {} : { body }),
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await response.json().catch(() => ({ message: 'Knowledge service returned an invalid response.' }));
    return { status: response.status, body: data };
  } catch {
    return { status: 503, body: { message: 'Knowledge service is unavailable.' } };
  }
}

module.exports = { callOracle };
