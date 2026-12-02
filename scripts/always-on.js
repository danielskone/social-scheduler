// npm run always-on : keeps this Mac ready to serve customers day and night.
//   - never goes to sleep (the screen may still turn off, that is fine)
//   - starts again by itself after a power cut
//   - wakes up for network access
// It asks for your Mac password once (that is the Mac asking, not Viral Post).
const { spawnSync, execFileSync } = require('child_process');

if (process.platform !== 'darwin') {
  console.log('This command is for your Mac.');
  process.exit(1);
}

console.log('\nType your Mac password when it asks (the letters stay hidden while you type), then press Return.\n');
const r = spawnSync('sudo', ['pmset', '-a', 'sleep', '0', 'disksleep', '0', 'autorestart', '1', 'womp', '1', 'displaysleep', '20'], { stdio: 'inherit' });
if (r.status !== 0) {
  console.log('\nThat did not work. Run npm run always-on again and type your Mac password.');
  process.exit(1);
}

const read = (cmd, args) => { try { return execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return ''; } };
const autoLogin = read('defaults', ['read', '/Library/Preferences/com.apple.loginwindow', 'autoLoginUser']);
const fileVault = /FileVault is On/i.test(read('fdesetup', ['status']));

console.log('\nDONE. This Mac will not sleep, and it turns itself back on after a power cut.');
if (autoLogin) {
  console.log(`It also signs in by itself as ${autoLogin}, so Viral Post comes back on its own after a restart.`);
} else {
  console.log(`
One more thing, so Viral Post comes back by itself after a power cut:
Open System Settings, then Users and Groups. Next to Automatically log in as, pick your name.
${fileVault ? 'Your Mac uses FileVault, which blocks this. Then you need to type your password once after each power cut.' : ''}`);
}
