// Gives the customer site its own web address, like https://app.viralattraction.com, for free
// with Cloudflare Tunnel. The Tailscale address keeps working too.
//   npm run own-address                      uses app.viralattraction.com
//   npm run own-address app.example.com      any other address on a domain you own
//
// First run: the domain is not on Cloudflare yet. It saves the domain's current email records
// (so nothing gets lost) and shows the steps to add the domain to Cloudflare's free plan.
// Second run, after the switch: it checks the email records are all still there, installs
// cloudflared, signs in to Cloudflare (a browser opens once), makes the tunnel and the address,
// and keeps the tunnel running in the background with launchd.
// The new address becomes the main one (links in emails, Facebook sign-in) with npm run launch,
// so Meta's reviewer keeps using the address they were given until the review is done.
const fs = require('fs');
const os = require('os');
const path = require('path');
const dns = require('dns').promises;
const { execFileSync, spawnSync } = require('child_process');
const { readEnv, writeEnv, restartIfOn } = require('./beta');

const root = path.join(__dirname, '..');
const PORT = 3100;
const TUNNEL = 'viralpost';
const LABEL = 'com.socialscheduler.cloudflare';
const cfDir = path.join(os.homedir(), '.cloudflared');
const plist = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LABEL}.plist`);
const logFile = path.join(root, 'data', 'cloudflare.log');
const uid = process.getuid ? process.getuid() : 0;
const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const resolver = new dns.Resolver();
resolver.setServers(['1.1.1.1', '8.8.8.8']);

// The records email and the website need. Hostinger email uses these names.
const CHECKS = (d) => [
  ['MX', d], ['TXT', d], ['A', d], ['CNAME', `www.${d}`], ['A', `www.${d}`], ['TXT', `_dmarc.${d}`],
  ['CNAME', `hostingermail-a._domainkey.${d}`], ['CNAME', `hostingermail-b._domainkey.${d}`], ['CNAME', `hostingermail-c._domainkey.${d}`],
  ['TXT', `default._domainkey.${d}`], ['CNAME', `autodiscover.${d}`], ['CNAME', `autoconfig.${d}`],
];
const show = (type, v) => (type === 'MX' ? `${v.priority} ${v.exchange}` : Array.isArray(v) ? v.join('') : String(v)).toLowerCase();

async function records(domain) {
  const out = {};
  for (const [type, name] of CHECKS(domain)) {
    try { out[`${type} ${name}`] = (await resolver.resolve(name, type)).map((v) => show(type, v)).sort(); } catch { /* not there */ }
  }
  return out;
}
const onCloudflare = async (domain) => {
  try { const ns = await resolver.resolveNs(domain); return ns.length > 0 && ns.every((n) => /\.ns\.cloudflare\.com\.?$/i.test(n)); } catch { return false; }
};

// cloudflared: use one that is installed, or download Cloudflare's own copy from GitHub.
function cloudflared() {
  const have = ['/usr/local/bin/cloudflared', '/opt/homebrew/bin/cloudflared', path.join(root, 'data', 'bin', 'cloudflared')].find((p) => fs.existsSync(p));
  if (have) return have;
  const arch = process.arch === 'arm64' ? 'arm64' : 'amd64';
  const dir = path.join(root, 'data', 'bin');
  fs.mkdirSync(dir, { recursive: true });
  const tgz = path.join(dir, 'cloudflared.tgz');
  console.log('Getting cloudflared from Cloudflare (about 20 MB)...');
  execFileSync('curl', ['-fsSL', '-o', tgz, `https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-darwin-${arch}.tgz`], { stdio: 'inherit' });
  execFileSync('tar', ['-xzf', tgz, '-C', dir]);
  fs.rmSync(tgz, { force: true });
  const bin = path.join(dir, 'cloudflared');
  fs.chmodSync(bin, 0o755);
  return bin;
}

const launchctl = (...args) => { try { return execFileSync('launchctl', args, { stdio: 'pipe' }).toString(); } catch { return null; } };
function runInBackground(bin, config) {
  fs.mkdirSync(path.dirname(plist), { recursive: true });
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const args = [bin, 'tunnel', '--no-autoupdate', '--config', config, 'run', TUNNEL];
  fs.writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array>${args.map((x) => `<string>${xml(x)}</string>`).join('')}</array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${xml(logFile)}</string>
  <key>StandardErrorPath</key><string>${xml(logFile)}</string>
</dict>
</plist>
`);
  launchctl('bootout', `gui/${uid}`, plist);
  if (launchctl('bootstrap', `gui/${uid}`, plist) === null) launchctl('load', '-w', plist);
}

async function main() {
  if (process.platform !== 'darwin') throw new Error('This command is for your Mac.');
  const env = readEnv();
  const host = String(process.argv[2] || env.SAAS_CUSTOM_HOST || 'app.viralattraction.com').toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+){2,}$/.test(host)) throw new Error(`"${host}" doesn't look like an address. Example: npm run own-address app.viralattraction.com`);
  const domain = host.split('.').slice(-2).join('.');
  const saved = path.join(root, 'data', `dns-before-${domain}.json`);
  writeEnv({ SAAS_CUSTOM_HOST: host });

  // 1. The domain must use Cloudflare's free DNS first.
  if (!(await onCloudflare(domain))) {
    const now = await records(domain);
    fs.mkdirSync(path.dirname(saved), { recursive: true });
    fs.writeFileSync(saved, JSON.stringify({ savedAt: new Date().toISOString(), records: now }, null, 2));
    console.log(`
Step 1 of 2: put ${domain} on Cloudflare (free). About 15 minutes.

I saved your current email and website settings for ${domain} (${Object.keys(now).length} records),
so I can check nothing gets lost.

1. Make a free Cloudflare account: https://dash.cloudflare.com/sign-up
2. Click Add a domain (or Onboard a domain). Type ${domain} and continue.
   Pick the Free plan at the bottom.
3. Cloudflare shows the records it found. Check that you see MX records (those are your email).
   Click Continue.
4. Cloudflare shows two nameservers, like anna.ns.cloudflare.com. Keep that page open.
5. Open Hostinger: https://hpanel.hostinger.com/domains
   Click ${domain}, then DNS / Nameservers, then Change nameservers.
   Pick Use custom nameservers, paste the two Cloudflare nameservers, and save.
6. Wait. It usually takes 10 minutes to a few hours. Cloudflare emails you when it is active.

Then paste this into Terminal again:

cd ~/social-scheduler && npm run own-address
`);
    return;
  }

  // 2. Check nothing for email got lost in the move.
  if (fs.existsSync(saved)) {
    const before = JSON.parse(fs.readFileSync(saved, 'utf8')).records || {};
    const now = await records(domain);
    const missing = Object.keys(before).filter((k) => !now[k] && !(k.startsWith('A www.') && now[`CNAME www.${domain}`]) && !(k.startsWith('CNAME www.') && now[`A www.${domain}`]));
    if (missing.length && !process.argv.includes('--anyway')) {
      console.log(`
${domain} is on Cloudflare now, but these settings from before are missing:
${missing.map((k) => `  ${k}  (was ${before[k].join(', ')})`).join('\n')}

Your email may not work without them. Open https://dash.cloudflare.com, click ${domain}, then DNS, Records.
Click Add record and add each one above, with Proxy status turned OFF (grey cloud).
Then run this again:

cd ~/social-scheduler && npm run own-address
`);
      process.exitCode = 1;
      return;
    }
    console.log(`Good: your email and website settings for ${domain} are all still there.`);
  }

  // 3. cloudflared, signed in once.
  const bin = cloudflared();
  fs.mkdirSync(cfDir, { recursive: true });
  if (!fs.existsSync(path.join(cfDir, 'cert.pem'))) {
    console.log(`\nA browser opens. Sign in to Cloudflare, click ${domain}, then click Authorize. Then come back here.\n`);
    const r = spawnSync(bin, ['tunnel', 'login'], { stdio: 'inherit', timeout: 15 * 60e3 });
    if (r.status !== 0 || !fs.existsSync(path.join(cfDir, 'cert.pem'))) throw new Error('Cloudflare sign-in did not finish. Run npm run own-address again.');
  }

  // 4. The tunnel and the address.
  const list = () => { try { return JSON.parse(execFileSync(bin, ['tunnel', 'list', '-o', 'json'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString()) || []; } catch { return []; } };
  let tunnel = list().find((t) => t.name === TUNNEL);
  if (!tunnel) {
    execFileSync(bin, ['tunnel', 'create', TUNNEL], { stdio: 'inherit' });
    tunnel = list().find((t) => t.name === TUNNEL);
  }
  if (!tunnel) throw new Error('Could not make the Cloudflare tunnel. Send a screenshot of this window for help.');
  const creds = path.join(cfDir, `${tunnel.id}.json`);
  if (!fs.existsSync(creds)) throw new Error(`The key file for the tunnel is missing (${creds}). In Cloudflare, delete the tunnel named ${TUNNEL} (Zero Trust, Networks, Tunnels), then run npm run own-address again.`);
  execFileSync(bin, ['tunnel', 'route', 'dns', '--overwrite-dns', TUNNEL, host], { stdio: 'inherit' });
  const config = path.join(cfDir, `${TUNNEL}.yml`);
  fs.writeFileSync(config, `tunnel: ${tunnel.id}
credentials-file: ${creds}
ingress:
  - hostname: ${host}
    service: http://localhost:${PORT}
  - service: http_status:404
`);
  runInBackground(bin, config);

  // 5. Check it opens.
  const url = `https://${host}`;
  console.log(`\nStarting ${url} ...`);
  let ok = false;
  for (let i = 0; i < 24 && !ok; i++) {
    await sleep(5000);
    try { ok = (await fetch(`${url}/healthz`)).ok; } catch { /* not yet */ }
  }
  writeEnv({ SAAS_CUSTOM_URL: url });
  const live = env.SAAS_LAUNCHED === '1';
  if (live) { writeEnv({ SAAS_PUBLIC_URL: url }); restartIfOn(); }
  console.log(`
${ok ? 'IT WORKS' : 'Almost done. It can take a few more minutes to start'}: ${url}
It runs by itself in the background, and starts again when your Mac restarts.
The old address ${env.SAAS_PUBLIC_URL || ''} keeps working too.
${live ? `
${url} is now the main address. One more step:
In your Meta app, go to Facebook Login for Business, Settings: https://developers.facebook.com/apps/
Under Valid OAuth Redirect URIs, add ${url}/auth/facebook/callback and click Save changes.` : `
It becomes the main address when you run npm run launch after Facebook approves the app.
Until then, keep sending people the old address.`}`);
}

main().catch((e) => { console.log(`\n${e.message}`); process.exitCode = 1; });
