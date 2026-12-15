const fs = require('node:fs');
const path = require('node:path');
const childProcess = require('node:child_process');
const root = __dirname;
const config = JSON.parse(fs.readFileSync(path.join(root, 'runtime-config.json'), 'utf8'));
const env = {
  ...process.env,
  ...config,
  NODE_ENV: 'production',
  HOSTNAME: '127.0.0.1',
  PORT: '3000',
  NODE_OPTIONS: '--max-old-space-size=1536',
};
const logDir = path.join(root, 'logs');
fs.mkdirSync(logDir, { recursive: true });
let stopping = false;
let activeOrigin = null;
let lastPublished = 0;
let publishing = false;
function registryLog(message) { fs.appendFileSync(path.join(logDir, 'registry.log'), new Date().toISOString() + ' ' + message + '\n'); }
async function publishOrigin() {
  if (stopping || publishing || !activeOrigin || Date.now() - lastPublished < 300000) return;
  publishing = true;
  const origin = activeOrigin;
  try {
    const response = await fetch(config.UPSTASH_REDIS_REST_URL, {
      method: 'POST', headers: {Authorization: 'Bearer ' + config.UPSTASH_REDIS_REST_TOKEN, 'Content-Type': 'application/json'},
      body: JSON.stringify(['SET', 'wakeel:dashboard:origin', origin, 'EX', '900']), signal: AbortSignal.timeout(10000),
    });
    const result = await response.json();
    if (!response.ok || result.result !== 'OK') throw new Error('Registry rejected update');
    if (activeOrigin === origin) lastPublished = Date.now();
    registryLog('Origin registration successful');
  } catch { registryLog('Origin registration failed; retrying automatically'); }
  finally { publishing = false; }
}
const registryTimer = setInterval(publishOrigin, 20000);

const children = new Set();

function run(name, executable, args) {
  if (stopping) return;
  const logPath = path.join(logDir, name + '.log');
  if (fs.existsSync(logPath) && fs.statSync(logPath).size > 10 * 1024 * 1024) {
    fs.writeFileSync(logPath, '');
  }
  const log = fs.createWriteStream(logPath, { flags: 'a' });
  const child = childProcess.spawn(executable, args, {
    cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(child);
  child.stdout.pipe(log, { end: false });
  child.stderr.pipe(log, { end: false });
  if (name === 'tunnel') {
    activeOrigin = null;
    let tunnelOutput = ''; 
    child.stderr.on('data', chunk => {
      tunnelOutput = (tunnelOutput + chunk.toString()).slice(-4096);
      const match = tunnelOutput.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (match && activeOrigin !== match[0]) {
        activeOrigin = match[0];
        lastPublished = 0;
        fs.writeFileSync(path.join(root, 'public-url.txt'), activeOrigin + '\n');
        void publishOrigin();
      }
    });
  }
  let restarted = false;
  function restart() {
    if (restarted) return;
    restarted = true;
    children.delete(child);
    log.end();
    if (!stopping) setTimeout(() => run(name, executable, args), 5000);
  }
  child.on('error', restart);
  child.on('exit', restart);
}
run('dashboard', path.join(root, 'runtime', 'node.exe'), [path.join(root, 'server', 'server.js')]);
run('tunnel', path.join(root, 'runtime', 'cloudflared.exe'), [
  'tunnel', '--no-autoupdate', '--url', 'http://127.0.0.1:3000',
]);
function stop() {
  stopping = true;
  clearInterval(registryTimer);
  for (const child of children) child.kill();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
