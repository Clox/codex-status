'use strict';
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
function syntheticEnvironment() {
  const home = process.env.HOME, profile = process.env.CODEX_HOME, url = process.env.PROBE_MODEL_URL;
  const parsed = /^http:\/\/127\.0\.0\.1:(\d{1,5})\/v1$/.exec(url || '');
  if (!parsed || !home || !profile || !process.env.PROBE_CODEX) throw Error('SYNTHETIC_PROBE_REQUIRED');
  const root = fs.realpathSync(home), codex = fs.realpathSync(profile);
  if (!root.startsWith(os.tmpdir() + '/codex-') || !codex.startsWith(root + '/') ||
      fs.existsSync(path.join(codex,'auth.json'))) throw Error('SYNTHETIC_PROBE_REQUIRED');
  const config = fs.readFileSync(path.join(codex,'config.toml'),'utf8');
  if (config !== 'model = "test-model"\nmodel_provider = "local_test"\n' +
      '[model_providers.local_test]\nname = "Synthetic"\nbase_url = "' + url +
      '"\nwire_api = "responses"\nrequires_openai_auth = false\n') throw Error('SYNTHETIC_PROBE_REQUIRED');
  return { HOME:root, CODEX_HOME:codex, PATH:'/usr/local/bin:/usr/bin:/bin', LANG:'C.UTF-8',
    XDG_CONFIG_HOME:root+'/config', XDG_CACHE_HOME:root+'/cache', XDG_DATA_HOME:root+'/data' };
}
module.exports = { syntheticEnvironment };
