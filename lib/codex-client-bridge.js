'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

function clientRequest(storePath, body) {
  const root = path.join(path.dirname(storePath), 'client');
  return new Promise((resolve, reject) => {
    let token;
    try { token = fs.readFileSync(path.join(root, 'token'), 'utf8'); }
    catch { reject(Error('CLIENT_SERVICE_UNAVAILABLE')); return; }
    const payload = JSON.stringify(body);
    const req = http.request({ socketPath: path.join(root, 'client.sock'), path: '/rpc', method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload) }, timeout: 35000 }, res => {
      let result = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { result += chunk; if (result.length > 32 * 1024 * 1024) req.destroy(Error('CLIENT_RESPONSE_TOO_LARGE')); });
      res.on('end', () => {
        try {
          const value = JSON.parse(result);
          if (res.statusCode !== 200) reject(Error(value.error || 'CLIENT_REQUEST_FAILED'));
          else resolve(value);
        } catch { reject(Error('CLIENT_RESPONSE_INVALID')); }
      });
    });
    req.on('timeout', () => req.destroy(Error('CLIENT_TIMEOUT')));
    req.on('error', () => reject(Error('CLIENT_SERVICE_UNAVAILABLE')));
    req.end(payload);
  });
}
module.exports = { clientRequest };
