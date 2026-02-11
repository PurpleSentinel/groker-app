import express from 'express';
import cors from 'cors';
import path from 'path';
import fs from 'fs/promises';
import { existsSync, readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Express app + basic middleware
const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));

const PORT = process.env.PORT || 3001;
const PATTERNS_DIR = path.join(process.cwd(), 'patterns');
const SERVER_VERSION = (() => {
  try {
    const pkgPath = path.join(__dirname, '..', 'package.json');
    const raw = readFileSync(pkgPath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed.version || '0.0.0';
  } catch (err) {
    return '0.0.0';
  }
})();

let GROK_PATTERNS = {};
let GROK_GROUPS = [];

function formatGroupName(name) {
  const parts = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  if (!parts.length) return name;
  return parts.map((part) => {
    const upper = part.toUpperCase();
    if (upper === 'AWS') return 'AWS';
    if (upper === 'BIND') return 'Bind';
    return `${part[0].toUpperCase()}${part.slice(1)}`;
  }).join(' ');
}

function parsePatternFile(contents) {
  const patterns = {};
  const order = [];
  const lines = contents.split(/\r?\n/);
  lines.forEach((line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    const match = trimmed.match(/^(\S+)\s+(.+)$/);
    if (!match) return;
    const name = match[1];
    const regex = match[2];
    if (!patterns[name]) order.push(name);
    patterns[name] = regex;
  });
  return { patterns, order };
}

async function loadPatternFiles() {
  try {
    const entries = await fs.readdir(PATTERNS_DIR, { withFileTypes: true });
    const files = entries.filter((e) => e.isFile()).map((e) => e.name).sort();
    const nextPatterns = {};
    const nextGroups = [];

    for (const file of files) {
      const filePath = path.join(PATTERNS_DIR, file);
      const raw = await fs.readFile(filePath, 'utf8');
      const parsed = parsePatternFile(raw);
      const groupName = formatGroupName(path.parse(file).name);
      for (const [name, value] of Object.entries(parsed.patterns)) {
        nextPatterns[name] = value;
      }
      nextGroups.push({
        name: groupName,
        patterns: parsed.order
      });
    }

    GROK_PATTERNS = nextPatterns;
    GROK_GROUPS = nextGroups;
  } catch (err) {
    console.error('Failed to load Grok patterns:', err.message);
  }
}

function normalizeType(type) {
  if (!type) return null;
  const trimmed = String(type).trim().toLowerCase();
  if (!trimmed) return null;
  if (['int', 'integer', 'long'].includes(trimmed)) return 'int';
  if (['float', 'double', 'number'].includes(trimmed)) return 'float';
  if (['bool', 'boolean'].includes(trimmed)) return 'bool';
  if (['string', 'str'].includes(trimmed)) return 'string';
  return trimmed;
}

function applyType(value, type) {
  if (value == null) return { value, parsed: null };
  if (!type || type === 'string') return { value, parsed: value };
  if (type === 'int') {
    const parsed = Number.parseInt(value, 10);
    return { value, parsed: Number.isNaN(parsed) ? null : parsed };
  }
  if (type === 'float') {
    const parsed = Number.parseFloat(value);
    return { value, parsed: Number.isNaN(parsed) ? null : parsed };
  }
  if (type === 'bool') {
    const normalized = String(value).toLowerCase();
    if (['true', '1', 'yes', 'y'].includes(normalized)) return { value, parsed: true };
    if (['false', '0', 'no', 'n'].includes(normalized)) return { value, parsed: false };
    return { value, parsed: null };
  }
  return { value, parsed: value };
}

function parseCustomPatterns(input) {
  if (!input || typeof input !== 'string') return { patterns: {}, errors: [] };
  const patterns = {};
  const errors = [];
  const lines = input.split(/\r?\n/);
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const match = trimmed.match(/^([A-Za-z0-9_]+)\s*=\s*(.+)$/);
    if (!match) {
      errors.push(`Line ${index + 1}: Expected NAME=REGEX`);
      return;
    }
    const name = match[1];
    const regex = match[2].trim();
    if (!regex) {
      errors.push(`Line ${index + 1}: Empty regex for ${name}`);
      return;
    }
    patterns[name] = regex;
  });
  return { patterns, errors };
}

function compileGrok(pattern, customPatterns = {}) {
  const errors = [];
  const fieldTypes = {};
  const usedPatterns = new Set();
  const fieldNameMap = new Map();
  const patternLibrary = { ...GROK_PATTERNS, ...customPatterns };
  if (typeof pattern !== 'string' || !pattern.trim()) {
    errors.push('Pattern is required');
    return { errors };
  }

  const expandFragment = (fragment, depth = 0) => {
    if (depth > 50) {
      errors.push('Pattern expansion too deep (possible recursion).');
      return fragment;
    }
    return fragment.replace(/%{([^}]+)}/g, (full, body) => {
      const parts = body.split(':').map((part) => part.trim());
      const name = parts[0];
      const field = parts[1] || null;
      const type = normalizeType(parts[2] || null);
      const definition = patternLibrary[name];
      if (!definition) {
        errors.push(`Unknown pattern: ${name}`);
        return full;
      }
      usedPatterns.add(name);
      const expandedDefinition = expandFragment(definition, depth + 1);
      if (field) {
        const isSimple = /^[A-Za-z_][A-Za-z0-9_]*$/.test(field);
        const isBracket = /^\[[^\]]+\](\[[^\]]+\])*$/.test(field);
        if (!isSimple && !isBracket) {
          errors.push(`Invalid field name: ${field}`);
          return full;
        }
        const safeField = isSimple
          ? field
          : field
              .replace(/^\[/, '')
              .replace(/\]$/g, '')
              .split('][')
              .map((part) => part.replace(/[^A-Za-z0-9_]/g, '_'))
              .join('__');
        fieldNameMap.set(safeField, field);
        if (type) fieldTypes[field] = type;
        return `(?<${safeField}>${expandedDefinition})`;
      }
      return `(?:${expandedDefinition})`;
    });
  };

  const replaced = expandFragment(pattern, 0);

  if (errors.length) return { errors };

  const source = `^${replaced}$`;
  let regex = null;
  try {
    regex = new RegExp(source, 'su');
  } catch (err) {
    errors.push(err.message || 'Invalid regex');
  }

  return {
    errors,
    regex,
    source,
    fieldTypes,
    usedPatterns: Array.from(usedPatterns),
    fieldNameMap
  };
}

// Data locations (all local to the current working directory)
const DATA_DIR = path.resolve(process.cwd(), 'data');
const DEFAULT_CLONES_DIR = path.join(DATA_DIR, 'clones');
const ARCHIVES_DIR = path.join(DATA_DIR, 'archives');
const JOBS_FILE = path.join(DATA_DIR, 'jobs.json');

// Ensure core directories exist
async function ensureDirs() {
  await fs.mkdir(DEFAULT_CLONES_DIR, { recursive: true });
  await fs.mkdir(ARCHIVES_DIR, { recursive: true });
}

// Timestamp for archive names
function formatDateStamp(d = new Date()) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${yyyy}${mm}${dd}_${hh}${min}`;
}

// Convert an SSH URL into a safe local mirror directory name
function repoDirFromSsh(sshUrl) {
  const repoPart = sshUrl.split('/').pop() || '';
  const cleaned = repoPart.endsWith('.git') ? repoPart.slice(0, -4) : repoPart;
  const safe = cleaned.replace(/[^A-Za-z0-9._-]/g, '_');
  return `${safe}.git`;
}

// Basic validation for GitHub SSH repo URLs
function isLikelyGithubSsh(url) {
  return /^git@github\.com:[^\s]+\.git$/i.test(url);
}

// Check whether a PID is still alive
function isProcessAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return false;
  }
}

// Run a command with safety checks, timeouts, and logging hooks
function runCommand(cmd, args, { cwd, onSpawn, shouldCancel, timeoutMs, onClose, onTick, tickMs } = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const safeResolve = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const safeReject = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    try {
      ensureSafeCommand(cmd, args);
    } catch (err) {
      return safeReject(err);
    }
    const child = spawn(cmd, args, { cwd, shell: false });
    if (onSpawn) onSpawn(child);
    let stdout = '';
    let stderr = '';
    let timeoutId = null;
    let tickId = null;

    child.stdout.on('data', (data) => {
      stdout += data.toString();
    });
    child.stderr.on('data', (data) => {
      stderr += data.toString();
    });
    if (timeoutMs) {
      timeoutId = setTimeout(() => {
        try {
          child.kill('SIGTERM');
        } catch (err) {
          // ignore
        }
        const err = new Error(`Command timed out after ${timeoutMs} ms: ${cmd} ${args.join(' ')}`);
        err.stdout = stdout;
        err.stderr = stderr;
        err.code = 'TIMEOUT';
        safeReject(err);
      }, timeoutMs);
    }
    if (onTick) {
      const interval = tickMs || 15000;
      tickId = setInterval(() => {
        try {
          if (child.pid && !isProcessAlive(child.pid)) {
            const err = new Error(`Command ended unexpectedly: ${cmd} ${args.join(' ')}`);
            err.stdout = stdout;
            err.stderr = stderr;
            err.code = 'MISSING_PID';
            return safeReject(err);
          }
          onTick();
        } catch (err) {
          // ignore
        }
      }, interval);
    }
    child.on('error', safeReject);
    child.on('close', (code) => {
      if (timeoutId) clearTimeout(timeoutId);
      if (tickId) clearInterval(tickId);
      if (onClose) {
        try {
          onClose({ code, stdout, stderr });
        } catch (err) {
          // ignore
        }
      }
      if (shouldCancel && shouldCancel()) {
        const err = new Error('Command cancelled');
        err.stdout = stdout;
        err.stderr = stderr;
        err.code = 'CANCELLED';
        return safeReject(err);
      }
      if (code === 0) {
        safeResolve({ stdout, stderr });
      } else {
        const err = new Error(`Command failed: ${cmd} ${args.join(' ')} (code ${code})`);
        err.stdout = stdout;
        err.stderr = stderr;
        err.code = code;
        safeReject(err);
      }
    });
  });
}

// Run a command without safety enforcement (for local credential checks)
function runRawCommand(cmd, args, { cwd } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, shell: false });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (data) => {
      stdout += data.toString();
    });
    child.stderr.on('data', (data) => {
      stderr += data.toString();
    });
    child.on('close', (code) => {
      resolve({ code, stdout, stderr });
    });
  });
}

// Check gh + ssh credential readiness
async function checkCredentials() {
  const gh = await runRawCommand('gh', ['auth', 'status', '-h', 'github.com']);
  const ssh = await runRawCommand('ssh-add', ['-l']);

  const ghOk = gh.code === 0;
  const sshHasIdentities =
    ssh.code === 0 && !/no identities/i.test(`${ssh.stdout} ${ssh.stderr}`);

  let overall = 'red';
  if (ghOk && sshHasIdentities) overall = 'green';
  else if (ghOk) overall = 'amber';

  return {
    gh: {
      ok: ghOk,
      message: ghOk ? 'Authenticated' : (gh.stderr || gh.stdout || 'Not authenticated').trim()
    },
    ssh: {
      ok: sshHasIdentities,
      message: sshHasIdentities
        ? 'SSH key loaded'
        : (ssh.stderr || ssh.stdout || 'No SSH key loaded').trim()
    },
    overall
  };
}

// Resolve and constrain clones directory to data/
function resolveClonesDir(inputDir) {
  if (!inputDir || typeof inputDir !== 'string') {
    return DEFAULT_CLONES_DIR;
  }
  const trimmed = inputDir.trim();
  if (!trimmed) return DEFAULT_CLONES_DIR;
  const candidate = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(DATA_DIR, trimmed);
  if (!candidate.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid clones dir: must be inside data/');
  }
  return candidate;
}

// Enforce a strict allowlist of read-only commands
function ensureSafeCommand(cmd, args) {
  if (cmd === 'git') {
    const joined = args.join(' ').toLowerCase();
    if (joined.includes('push') || joined.includes('commit') || joined.includes('set-url')) {
      throw new Error('Unsafe git command blocked');
    }
    const isMirrorClone = args[0] === 'clone' && args[1] === '--mirror';
    const isRemoteUpdate =
      args[0] === '-C' &&
      args[2] === 'remote' &&
      args[3] === 'update' &&
      args[4] === '--prune';
    if (!isMirrorClone && !isRemoteUpdate) {
      throw new Error(`Unsafe git command blocked: git ${args.join(' ')}`);
    }
    return;
  }

  if (cmd === 'gh') {
    const isRepoList = args[0] === 'repo' && args[1] === 'list';
    if (!isRepoList) {
      throw new Error(`Unsafe gh command blocked: gh ${args.join(' ')}`);
    }
    return;
  }

  if (cmd === 'zip') {
    const isZip = args[0] === '-r';
    if (!isZip) {
      throw new Error(`Unsafe zip command blocked: zip ${args.join(' ')}`);
    }
    return;
  }

  throw new Error(`Unsafe command blocked: ${cmd}`);
}

// List repos via gh CLI
async function listRepos(org, limit = 1000) {
  const args = ['repo', 'list', org, '--json', 'name,sshUrl', '--limit', String(limit)];
  const { stdout } = await runCommand('gh', args);
  const parsed = JSON.parse(stdout);
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((r) => r && r.sshUrl && r.name);
}

// In-memory job registry (persisted to data/jobs.json)
const jobs = new Map();

// Load job history (with recovery for truncated files)
async function loadJobs() {
  try {
    const raw = await fs.readFile(JOBS_FILE, 'utf8');
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (err) {
      const lastBracket = raw.lastIndexOf(']');
      if (lastBracket !== -1) {
        const recovered = raw.slice(0, lastBracket + 1);
        parsed = JSON.parse(recovered);
        await fs.writeFile(JOBS_FILE, JSON.stringify(parsed, null, 2));
        console.warn('Recovered jobs.json by trimming trailing data.');
      } else {
        throw err;
      }
    }
    if (Array.isArray(parsed)) {
      for (const job of parsed) {
        if (job && job.id) jobs.set(job.id, job);
      }
    }
  } catch (err) {
    if (err.code !== 'ENOENT') {
      console.error('Failed to load jobs history:', err.message);
    }
  }
}

// Serialize job writes to prevent file corruption
let saveJobsLock = Promise.resolve();

// Atomic job history save
async function saveJobs() {
  const list = Array.from(jobs.values());
  const payload = JSON.stringify(list, null, 2);
  saveJobsLock = saveJobsLock.then(async () => {
    await fs.mkdir(DATA_DIR, { recursive: true });
    const tempFile = `${JOBS_FILE}.${Date.now()}.tmp`;
    await fs.writeFile(tempFile, payload);
    await fs.rename(tempFile, JOBS_FILE);
  }).catch((err) => {
    console.error('Failed to save jobs:', err.message);
  });
  return saveJobsLock;
}

// Create a new job object
function createJob() {
  const id = `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const job = {
    id,
    status: 'queued',
    logs: [],
    commands: [],
    current: 0,
    total: 0,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    archiveName: null,
    dryRun: false,
    error: null,
    errorDetail: null,
    cancelRequested: false,
    cancelReason: null,
    lastUpdatedAt: new Date().toISOString(),
    currentPid: null,
    runningCommand: null
  };
  jobs.set(id, job);
  saveJobs().catch((err) => console.error('Failed to save jobs:', err.message));
  return job;
}

// Append a log line and persist job state
function logJob(job, message) {
  const line = `[${new Date().toISOString()}] ${message}`;
  job.logs.push(line);
  job.lastUpdatedAt = new Date().toISOString();
  saveJobs().catch((err) => console.error('Failed to save jobs:', err.message));
}

// Mark job as cancelled
function cancelJob(job, reason = 'Cancelled by user') {
  job.cancelRequested = true;
  job.cancelReason = reason;
  job.status = 'cancelled';
  job.finishedAt = new Date().toISOString();
  logJob(job, reason);
  saveJobs().catch((err) => console.error('Failed to save jobs:', err.message));
}

// Execute a backup job (clone/update, then zip)
async function runBackupJob(job, { org, limit, repos, dryRun, clonesDir }) {
  job.status = 'running';
  job.dryRun = Boolean(dryRun);
  logJob(job, `Starting backup for ${org}`);
  const clonesDirAbs = resolveClonesDir(clonesDir);
  await fs.mkdir(clonesDirAbs, { recursive: true });
  job.clonesDir = clonesDirAbs;
  job.cancelRequested = false;
  job.currentPid = null;

  let repoList = repos;
  if (!repoList || repoList.length === 0) {
    logJob(job, `Listing repositories via gh (limit ${limit})`);
    repoList = await listRepos(org, limit);
  }

  const filtered = repoList.filter((r) => r && r.sshUrl && isLikelyGithubSsh(r.sshUrl));
  job.total = filtered.length;
  logJob(job, `Found ${job.total} repositories to mirror`);

  for (const repo of filtered) {
    if (job.cancelRequested) return;
    job.current += 1;
    const repoDir = repoDirFromSsh(repo.sshUrl);
    const targetDir = path.join(clonesDirAbs, repoDir);
    const cloneCmd = `git clone --mirror ${repo.sshUrl} ${targetDir}`;
    const updateCmd = `git -C ${targetDir} remote update --prune`;
    if (existsSync(targetDir)) {
      logJob(job, `Updating ${repoDir}`);
      job.commands.push(updateCmd);
      if (!dryRun) {
        job.runningCommand = `git -C ${targetDir} remote update --prune`;
        logJob(job, `Spawn: ${job.runningCommand}`);
        await runCommand('git', ['-C', targetDir, 'remote', 'update', '--prune'], {
          onSpawn: (child) => {
            job.currentPid = child.pid || null;
            logJob(job, `PID: ${job.currentPid || 'unknown'}`);
          },
          shouldCancel: () => job.cancelRequested,
          timeoutMs: 120000,
          onTick: () => {
            logJob(job, `Still running: ${job.runningCommand}`);
          },
          onClose: ({ code, stderr }) => {
            job.currentPid = null;
            job.runningCommand = null;
            logJob(job, `Git update exit code ${code}${stderr ? `: ${stderr.trim()}` : ''}`);
          }
        });
        logJob(job, `Finished update ${repoDir}`);
      }
    } else {
      logJob(job, `Cloning ${repo.sshUrl}`);
      job.commands.push(cloneCmd);
      if (!dryRun) {
        job.runningCommand = `git clone --mirror ${repo.sshUrl} ${targetDir}`;
        logJob(job, `Spawn: ${job.runningCommand}`);
        await runCommand('git', ['clone', '--mirror', repo.sshUrl, targetDir], {
          onSpawn: (child) => {
            job.currentPid = child.pid || null;
            logJob(job, `PID: ${job.currentPid || 'unknown'}`);
          },
          shouldCancel: () => job.cancelRequested,
          timeoutMs: 120000,
          onTick: () => {
            logJob(job, `Still running: ${job.runningCommand}`);
          },
          onClose: ({ code, stderr }) => {
            job.currentPid = null;
            job.runningCommand = null;
            logJob(job, `Git clone exit code ${code}${stderr ? `: ${stderr.trim()}` : ''}`);
          }
        });
        logJob(job, `Finished clone ${repoDir}`);
      }
    }
    if (job.cancelRequested) return;
  }

  if (dryRun) {
    logJob(job, 'Dry-run enabled: skipping zip creation');
  } else {
    const archiveName = `${formatDateStamp()}_${org}_clone_mirror.zip`;
    const archivePath = path.join(ARCHIVES_DIR, archiveName);
    const clonesRelative = path.relative(DATA_DIR, clonesDirAbs);
    job.commands.push(`zip -r ${archivePath} ${clonesRelative} (cwd ${DATA_DIR})`);
    logJob(job, `Compressing source: ${path.join(DATA_DIR, clonesRelative)}`);
    logJob(job, `Archive output: ${archivePath}`);
    logJob(job, `Zip command: zip -r ${archivePath} ${clonesRelative} (cwd ${DATA_DIR})`);
    const zipStart = Date.now();
    try {
      job.runningCommand = `zip -r ${archivePath} ${clonesRelative} (cwd ${DATA_DIR})`;
      await runCommand('zip', ['-r', archivePath, clonesRelative], {
        cwd: DATA_DIR,
        onSpawn: (child) => {
          job.currentPid = child.pid || null;
          logJob(job, `PID: ${job.currentPid || 'unknown'}`);
        },
        shouldCancel: () => job.cancelRequested,
        onTick: () => {
          logJob(job, `Still running: ${job.runningCommand}`);
        },
        onClose: ({ code, stderr }) => {
          job.currentPid = null;
          job.runningCommand = null;
          logJob(job, `Zip exit code ${code}${stderr ? `: ${stderr.trim()}` : ''}`);
        }
      });
      const zipMs = Date.now() - zipStart;
      logJob(job, `Compression success (${zipMs} ms)`);
      job.archiveName = archiveName;
    } catch (err) {
      const zipMs = Date.now() - zipStart;
      logJob(job, `Compression failure (${zipMs} ms): ${err.message}`);
      throw err;
    }
  }
  job.currentPid = null;
  if (job.cancelRequested) return;
  job.status = 'completed';
  job.finishedAt = new Date().toISOString();
  logJob(job, 'Backup completed');
  saveJobs().catch((err) => console.error('Failed to save jobs:', err.message));
}

// Build a dry-run command list for UI preview
function buildPlannedCommands(repos, clonesDirAbs) {
  const commands = [];
  for (const repo of repos) {
    const repoDir = repoDirFromSsh(repo.sshUrl);
    const targetDir = path.join(clonesDirAbs, repoDir);
    if (existsSync(targetDir)) {
      commands.push(`git -C ${targetDir} remote update --prune`);
    } else {
      commands.push(`git clone --mirror ${repo.sshUrl} ${targetDir}`);
    }
  }
  return commands;
}

// Health / diagnostics
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    dataDir: DATA_DIR,
    jobsFile: JOBS_FILE,
    jobsCount: jobs.size
  });
});

app.get('/api/version', (req, res) => {
  res.json({
    ok: true,
    serverVersion: SERVER_VERSION
  });
});

app.get('/api/changelog', async (req, res) => {
  try {
    const filePath = path.join(process.cwd(), 'public', 'CHANGELOG.md');
    const text = await fs.readFile(filePath, 'utf8');
    res.type('text/plain').send(text);
  } catch (err) {
    res.status(404).send('Changelog not found.');
  }
});

// Grok pattern list
app.get('/api/grok/patterns', (req, res) => {
  const names = Object.keys(GROK_PATTERNS).sort();
  res.json({ patterns: names, groups: GROK_GROUPS });
});

app.get('/api/grok/patterns/:name', (req, res) => {
  const name = String(req.params.name || '').trim();
  if (!name) return res.status(400).json({ error: 'name is required' });
  const definition = GROK_PATTERNS[name];
  if (!definition) return res.status(404).json({ error: 'pattern not found' });
  res.json({ name, source: definition });
});

// Grok debugger endpoint
app.post('/api/grok', (req, res) => {
  const { pattern, line, customPatterns } = req.body || {};
  const parsedCustom = parseCustomPatterns(customPatterns);
  if (parsedCustom.errors.length) {
    return res.status(400).json({
      ok: false,
      errors: parsedCustom.errors
    });
  }
  const result = compileGrok(pattern, parsedCustom.patterns);
  if (result.errors && result.errors.length) {
    return res.status(400).json({
      ok: false,
      errors: result.errors,
      regex: result.source || null,
      usedPatterns: result.usedPatterns || []
    });
  }
  if (!result.regex) {
    return res.status(400).json({
      ok: false,
      errors: ['Failed to compile pattern'],
      regex: result.source || null,
      usedPatterns: result.usedPatterns || []
    });
  }
  if (typeof line !== 'string' || !line.trim()) {
    return res.status(400).json({
      ok: false,
      errors: ['Log line is required'],
      regex: result.source || null,
      usedPatterns: result.usedPatterns || []
    });
  }

  const normalizedLine = line
    .replace(/\r\n/g, '\n')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();
  const match = result.regex.exec(normalizedLine);
  const debugPayload = {
    rawLength: line.length,
    normalizedLength: normalizedLine.length,
    rawCodes: Array.from(line).map((ch) => ch.codePointAt(0)),
    normalizedCodes: Array.from(normalizedLine).map((ch) => ch.codePointAt(0)),
    regexSource: result.source || null,
    regexFlags: result.regex?.flags || null,
    normalizedLine,
    regexSourceCodes: result.source ? Array.from(result.source).map((ch) => ch.codePointAt(0)) : null
  };

  const fallbackTests = {};
  if (result.source) {
    try {
      fallbackTests.noFlags = new RegExp(result.source).test(normalizedLine);
    } catch (err) {
      fallbackTests.noFlags = `err:${err.message}`;
    }
    if (result.regex?.flags) {
      try {
        fallbackTests.flags = new RegExp(result.source, result.regex.flags).test(normalizedLine);
      } catch (err) {
        fallbackTests.flags = `err:${err.message}`;
      }
    }
  }

  if (!match) {
    const debug = {
      ...debugPayload,
      testNormalized: result.regex ? result.regex.test(normalizedLine) : false,
      fallbackTests
    };
    return res.json({
      ok: false,
      errors: ['No match'],
      regex: result.source,
      usedPatterns: result.usedPatterns || [],
      groups: [],
      fullMatch: null,
      debug
    });
  }

  const groups = [];
  const captured = match.groups || {};
  for (const [safeName, value] of Object.entries(captured)) {
    const name = result.fieldNameMap?.get(safeName) || safeName;
    const type = result.fieldTypes[name] || null;
    const { parsed } = applyType(value, type);
    groups.push({
      name,
      value,
      type,
      parsed,
      length: typeof value === 'string' ? value.length : 0
    });
  }
  groups.sort((a, b) => a.name.localeCompare(b.name));

  return res.json({
    ok: true,
    errors: [],
    regex: result.source,
    usedPatterns: result.usedPatterns || [],
    fullMatch: match[0],
    groups,
    debug: {
      ...debugPayload,
      testNormalized: true,
      fallbackTests
    }
  });
});

// Repo listing endpoint
app.get('/api/repos', async (req, res) => {
  const org = req.query.org;
  const limit = Number(req.query.limit || 1000);
  if (!org) {
    return res.status(400).json({ error: 'org is required' });
  }
  try {
    const repos = await listRepos(org, limit);
    res.json({ repos });
  } catch (err) {
    res.status(500).json({ error: err.message, stderr: err.stderr });
  }
});

// Start a backup job
app.post('/api/jobs', async (req, res) => {
  const { org, limit = 1000, repos = [], dryRun = false, clonesDir } = req.body || {};
  if (!org) {
    return res.status(400).json({ error: 'org is required' });
  }

  const job = createJob();
  job.clonesDir = null;
  res.status(202).json({ jobId: job.id });

  try {
    await runBackupJob(job, { org, limit, repos, dryRun, clonesDir });
  } catch (err) {
    if (err.code === 'CANCELLED' || err.message === 'Command cancelled' || job.cancelRequested) {
      if (job.status !== 'cancelled') {
        cancelJob(job, job.cancelReason || 'Job cancelled');
      }
      return;
    }
    job.status = 'failed';
    job.error = err.message;
    job.errorDetail = err.stderr || err.stdout || null;
    job.finishedAt = new Date().toISOString();
    logJob(job, `Backup failed: ${err.message}`);
    if (err.stderr) {
      logJob(job, err.stderr.trim());
    }
    if (err.message && err.message.toLowerCase().includes('unsafe')) {
      job.error = `Safety block: ${err.message}`;
    }
    saveJobs().catch((saveErr) => console.error('Failed to save jobs:', saveErr.message));
  }
});

// Compute dry-run command list
app.post('/api/plan', async (req, res) => {
  const { org, repos = [], clonesDir } = req.body || {};
  if (!org) {
    return res.status(400).json({ error: 'org is required' });
  }
  try {
    const clonesDirAbs = resolveClonesDir(clonesDir);
    await fs.mkdir(clonesDirAbs, { recursive: true });
    const filtered = repos.filter((r) => r && r.sshUrl && isLikelyGithubSsh(r.sshUrl));
    const commands = buildPlannedCommands(filtered, clonesDirAbs);
    res.json({ commands, clonesDir: clonesDirAbs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get a job by id
app.get('/api/jobs/:id', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'job not found' });
  res.json(job);
});

// List all jobs
app.get('/api/jobs', (req, res) => {
  res.json({ jobs: Array.from(jobs.values()) });
});

// Cancel a running job
app.post('/api/jobs/:id/cancel', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'job not found' });
  if (job.status !== 'running') {
    return res.status(409).json({ error: 'job not running' });
  }
  cancelJob(job, 'Cancel requested');
  if (job.currentPid) {
    try {
      process.kill(job.currentPid, 'SIGTERM');
      setTimeout(() => {
        try {
          process.kill(job.currentPid, 'SIGKILL');
        } catch (err) {
          // ignore
        }
      }, 2000);
    } catch (err) {
      // ignore
    }
  }
  res.json({ ok: true });
});

// List archives
app.get('/api/archives', async (req, res) => {
  const entries = await fs.readdir(ARCHIVES_DIR, { withFileTypes: true });
  const files = entries.filter((e) => e.isFile() && e.name.endsWith('.zip')).map((e) => e.name);
  res.json({ archives: files });
});

// Download an archive
app.get('/api/archives/:name', async (req, res) => {
  const name = req.params.name;
  const safe = name.replace(/[^A-Za-z0-9._-]/g, '');
  if (!safe.endsWith('.zip')) return res.status(400).json({ error: 'invalid archive name' });
  const filePath = path.join(ARCHIVES_DIR, safe);
  if (!existsSync(filePath)) return res.status(404).json({ error: 'not found' });
  res.download(filePath);
});

// Credential status endpoint
app.get('/api/credentials', async (req, res) => {
  const status = await checkCredentials();
  res.json(status);
});

// Serve built frontend (if present)
app.use(express.static(path.join(process.cwd(), 'dist')));
app.get('*', (req, res) => {
  res.sendFile(path.join(process.cwd(), 'dist', 'index.html'));
});

// Boot sequence
await loadPatternFiles();
await ensureDirs();
await loadJobs();
setInterval(() => {
  const now = Date.now();
  for (const job of jobs.values()) {
    if (job.status !== 'running') continue;
    if (!job.currentPid) continue;
    const last = Date.parse(job.lastUpdatedAt || '') || 0;
    const staleMs = now - last;
    if (staleMs < 120000) continue;
    if (!isProcessAlive(job.currentPid)) {
      job.status = 'failed';
      job.error = `Process exited unexpectedly (pid ${job.currentPid})`;
      job.errorDetail = job.runningCommand || null;
      job.finishedAt = new Date().toISOString();
      logJob(job, `Backup failed: process exited unexpectedly (pid ${job.currentPid})`);
      job.currentPid = null;
      job.runningCommand = null;
      saveJobs().catch((err) => console.error('Failed to save jobs:', err.message));
    }
  }
}, 10000);
app.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});
